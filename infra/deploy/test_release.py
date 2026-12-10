"""DB-free installer tests; no systemd, SSH or real host paths."""
import hashlib
import io
import json
import os
import types
import pathlib
import tarfile
import tempfile
import unittest
from unittest.mock import patch

from release import Deployment, Refusal, extract_archive, identity, node_supported

REV = "a" * 40
FIRST = "2026-12-07T09-00-00-000Z_aaaaaaaaaaaa"
SECOND = "2026-12-07T09-01-00-000Z_aaaaaaaaaaaa"
COLD = {"ActiveState": "inactive", "SubState": "dead", "Result": "success", "MainPID": "0"}


def archive(release, extra=None):
  output = io.BytesIO()
  with tarfile.open(fileobj=output, mode="w:gz") as tar:
    for name, data in {
      "apps/web/server.js": "fixture",
      "apps/web/release.json": json.dumps(identity("web", release, REV)),
    }.items():
      data = data.encode()
      member = tarfile.TarInfo(name)
      member.size = len(data)
      tar.addfile(member, io.BytesIO(data))
    for name in ["apps/web/public", "apps/web/.next/static"]:
      member = tarfile.TarInfo(name)
      member.type = tarfile.DIRTYPE
      tar.addfile(member)
    if extra:
      tar.addfile(extra)
  return output.getvalue()


class RuntimeVersionTest(unittest.TestCase):
  def test_stable_same_major_minimum(self):
    for version in ("v24.23.0", "v24.23.1", "v24.24.0"):
      self.assertTrue(node_supported(version), version)
    for version in ("v24.20.0", "v24.22.9", "v25.0.0", "v23.99.0",
                    "v24.23.0-rc.1", "v24.023.0", "24.23.0", "v24.23.0\n"):
      self.assertFalse(node_supported(version), version)


class InstallerTest(unittest.TestCase):
  def setUp(self):
    self.temp = tempfile.TemporaryDirectory()
    self.addCleanup(self.temp.cleanup)
    self.root = pathlib.Path(self.temp.name)
    self.deploy = Deployment("staging", "web", self.root)
    self.deploy.releases.mkdir(parents=True)
    protected = patch("release.protected_dir")
    protected.start()
    self.addCleanup(protected.stop)
    for mock in [patch.object(self.deploy, "verify_port"), patch("release.command", return_value="")]:
      mock.start()
      self.addCleanup(mock.stop)
    # Restore writable directory modes for unprivileged test cleanup.
    self.addCleanup(self.make_writable)

  def make_writable(self):
    for directory in self.root.rglob("*"):
      if directory.is_dir() and not directory.is_symlink():
        directory.chmod(0o755)

  def install(self, release, data=None, digest=None):
    data = archive(release) if data is None else data
    return self.deploy.install(release, REV, digest or hashlib.sha256(data).hexdigest(), io.BytesIO(data))

  def test_install_idempotent_and_corrupt(self):
    data = archive(FIRST)
    self.assertFalse(self.install(FIRST, data)["unchanged"])
    self.assertTrue(self.install(FIRST, data)["unchanged"])
    with self.assertRaises(Refusal):
      self.install(SECOND, digest="0" * 64)
    self.assertFalse((self.deploy.releases / SECOND).exists())
    self.assertIsNone(self.deploy.selected())

  def test_reject_traversal_symlink_and_wrong_identity(self):
    for name, target in [("../escape", None), ("outside", "../../escape"), ("link", "/etc/passwd")]:
      bad = tarfile.TarInfo(name)
      if target:
        bad.type = tarfile.SYMTYPE
        bad.linkname = target
      with self.assertRaises(Refusal):
        self.install(FIRST, archive(FIRST, bad))
    with self.assertRaises(Refusal):
      self.install(FIRST, archive(SECOND))
    self.assertFalse((self.deploy.releases / FIRST).exists())

  def test_activation_failure_restores_previous(self):
    self.install(FIRST)
    self.install(SECOND)
    self.deploy.point(FIRST)
    with patch.object(self.deploy, "service_state", return_value={"ActiveState": "active"}), \
         patch.object(self.deploy, "healthy"), patch.object(self.deploy, "system") as system, \
         patch.object(self.deploy, "wait_healthy", side_effect=[Refusal("failed"), None]):
      with self.assertRaisesRegex(Refusal, "restored"):
        self.deploy.activation(SECOND)
      self.assertEqual(system.call_count, 2)
    self.assertEqual(self.deploy.selected(), FIRST)
    self.assertFalse(self.deploy.pending.exists())

  def test_first_failure_stops_and_clears_pointer(self):
    self.install(FIRST)
    with patch.object(self.deploy, "service_state", return_value={"ActiveState": "inactive"}), \
         patch.object(self.deploy, "system") as system, \
         patch.object(self.deploy, "wait_healthy", side_effect=Refusal("failed")):
      with self.assertRaisesRegex(Refusal, "stopped"):
        self.deploy.activation(FIRST)
      system.assert_called_with("stop")
    self.assertIsNone(self.deploy.selected())
    self.assertFalse(self.deploy.pending.exists())

  def test_success_and_explicit_rollback(self):
    self.install(FIRST)
    self.install(SECOND)
    with patch.object(self.deploy, "service_state", side_effect=[COLD, {"ActiveState": "active"}, {"ActiveState": "active"}]), \
         patch.object(self.deploy, "healthy"), patch.object(self.deploy, "system"), \
         patch.object(self.deploy, "wait_healthy"):
      self.deploy.activation(FIRST)
      self.deploy.activation(SECOND)
      self.deploy.activation(FIRST, rollback=True)
    self.assertEqual(self.deploy.selected(), FIRST)

  def test_cold_activation_and_same_release_start(self):
    self.install(FIRST)
    self.install(SECOND)
    self.deploy.point(FIRST)
    with patch.object(self.deploy, "service_state", return_value=COLD), \
         patch.object(self.deploy, "healthy") as healthy, patch.object(self.deploy, "system") as system, \
         patch.object(self.deploy, "wait_healthy") as wait:
      self.assertFalse(self.deploy.activation(SECOND)["unchanged"])
      self.assertFalse(self.deploy.activation(SECOND)["unchanged"])
      self.assertEqual(system.call_count, 2)
      system.assert_called_with("restart")
      healthy.assert_not_called()
      wait.assert_called_with(SECOND)
    self.assertEqual(self.deploy.selected(), SECOND)
    self.assertFalse(self.deploy.pending.exists())

  def test_cold_failure_restores_stopped_pointer(self):
    self.install(FIRST)
    self.install(SECOND)
    self.deploy.point(FIRST)
    with patch.object(self.deploy, "service_state", return_value=COLD), \
         patch.object(self.deploy, "system") as system, \
         patch.object(self.deploy, "wait_healthy", side_effect=Refusal("failed")) as wait:
      with self.assertRaisesRegex(Refusal, "restored-stopped"):
        self.deploy.activation(SECOND)
      self.assertEqual([call.args for call in system.call_args_list], [("restart",), ("stop",)])
      wait.assert_called_once_with(SECOND)
    self.assertEqual(self.deploy.selected(), FIRST)
    self.assertFalse(self.deploy.pending.exists())

  def test_cold_interruption_recovery(self):
    self.install(FIRST)
    self.install(SECOND)
    self.deploy.point(SECOND)
    self.deploy.record_pending(FIRST, SECOND, True)
    saved = json.loads(self.deploy.pending.read_text())
    self.assertTrue(saved["previousCold"])
    failed = {**COLD, "Result": "exit-code"}
    with patch.object(self.deploy, "service_state", side_effect=[failed, failed, COLD]), \
         patch.object(self.deploy, "system") as system:
      self.assertEqual(self.deploy.recover(saved["previous"], saved["previousCold"]), "restored-stopped")
      self.assertEqual([call.args for call in system.call_args_list], [("stop",), ("reset-failed",)])
    self.assertEqual(self.deploy.selected(), FIRST)
    self.assertFalse(self.deploy.pending.exists())

  def test_cold_rejects_bad_state_and_occupied_port(self):
    self.install(FIRST)
    self.install(SECOND)
    self.deploy.point(FIRST)
    for state in ({**COLD, "ActiveState": "failed"}, {**COLD, "ActiveState": "activating"},
                  {**COLD, "MainPID": "123"}, {**COLD, "Result": "exit-code"}):
      with patch.object(self.deploy, "service_state", return_value=state), \
           patch.object(self.deploy, "system") as system:
        with self.assertRaises(Refusal):
          self.deploy.activation(SECOND)
        system.assert_not_called()
    with patch.object(self.deploy, "service_state", return_value=COLD), \
         patch("release.command", return_value="listener"), patch.object(self.deploy, "system") as system:
      with self.assertRaisesRegex(Refusal, "port already in use"):
        self.deploy.activation(SECOND)
      system.assert_not_called()
    self.assertEqual(self.deploy.selected(), FIRST)
    self.assertFalse(self.deploy.pending.exists())

  def test_production_does_not_accept_cold_previous(self):
    with patch.object(self.deploy, "environment", "production"), \
         patch.object(self.deploy, "service_state", return_value=COLD), \
         patch.object(self.deploy, "healthy", side_effect=Refusal("Service not active")) as healthy:
      with self.assertRaisesRegex(Refusal, "Previous release is unhealthy"):
        self.deploy.previous_mode(FIRST)
      healthy.assert_called_once_with(FIRST)

  def test_failed_stop_preserves_pending(self):
    self.install(FIRST)
    with patch.object(self.deploy, "service_state", return_value={"ActiveState": "inactive"}), \
         patch.object(self.deploy, "system", side_effect=Refusal("systemd failed")), \
         patch.object(self.deploy, "stop", side_effect=Refusal("stop failed")):
      with self.assertRaisesRegex(Refusal, "stop failed"):
        self.deploy.activation(FIRST)
    self.assertTrue(self.deploy.pending.exists())
    self.assertEqual(self.deploy.selected(), FIRST)

  def test_status_distinguishes_selected_and_running(self):
    self.install(FIRST)
    self.install(SECOND)
    self.deploy.point(SECOND)
    with patch.object(self.deploy, "service_state", return_value={"ActiveState": "active"}), \
         patch.object(self.deploy, "process_release", return_value=FIRST), \
         patch.object(self.deploy, "verify_listener"), \
         patch.object(self.deploy, "http_json", return_value=identity("web", FIRST, REV)):
      status = self.deploy.status()
    self.assertEqual(status["current"]["release"], SECOND)
    self.assertEqual(status["running"]["release"], FIRST)
    self.assertEqual(status["reportedIdentity"]["release"], FIRST)
    self.assertFalse(status["healthy"])

  def test_environment_isolation(self):
    self.install(FIRST)
    other = Deployment("production", "web", self.root)
    other.releases.mkdir(parents=True)
    self.deploy.point(FIRST)
    self.assertIsNone(other.selected())
    self.assertFalse((other.releases / FIRST).exists())

  def test_pending_blocks_mutation(self):
    self.install(FIRST)
    self.deploy.record_pending(None, FIRST)
    with self.assertRaises(Refusal):
      self.install(SECOND)
    with self.assertRaises(Refusal):
      self.deploy.activation(FIRST)

  def test_concurrent_lock_rejected(self):
    fstat = os.fstat
    def root_owned(fd):
      result = fstat(fd)
      return types.SimpleNamespace(st_mode=result.st_mode, st_uid=0)
    with patch("release.os.fstat", side_effect=root_owned):
      with self.deploy.lock():
        with self.assertRaisesRegex(Refusal, "already in progress"):
          with self.deploy.lock():
            self.fail("Second lock acquired")
      with self.deploy.lock():
        pass

  def test_archive_internal_links(self):
    path = self.root / "fixture.tar.gz"
    link = tarfile.TarInfo("apps/web/server-link.js")
    link.type = tarfile.SYMTYPE
    link.linkname = "server.js"
    path.write_bytes(archive(FIRST, link))
    dest = self.root / "out"
    dest.mkdir()
    extract_archive(path, dest)
    self.assertEqual((dest / "apps/web/server-link.js").read_text(), "fixture")


if __name__ == "__main__":
  unittest.main()
