"""Isolated infrastructure revision tests; no actual root or systemd actions."""
import contextlib
import gzip
import importlib.util
import io
import json
import os
from pathlib import Path
import stat
import sys
import tarfile
import tempfile
import types
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "deploy"))
sys.path.insert(0, str(Path(__file__).resolve().parent))
spec = importlib.util.spec_from_file_location("infra_revision", Path(__file__).with_name("infra-revision.py"))
infra = importlib.util.module_from_spec(spec)
spec.loader.exec_module(infra)


def bundle(revision, value, extra=None, tamper=False, legacy=False, apex=False, pre_backup=False, pre_prometheus=False, pre_monitor=False, pre_offsite=False):
  release = "2026-12-08T00-00-00-000Z_" + revision[:12]
  mappings = infra.LEGACY_MAPPINGS if legacy else (infra.NGINX_MAPPINGS if pre_backup else infra.BACKUP_MAPPINGS if pre_prometheus else infra.PROMETHEUS_MAPPINGS if pre_monitor else infra.MONITOR_MAPPINGS if pre_offsite else infra.MAPPINGS)
  files = {name: (name + value).encode() for name, _, _, _ in mappings}
  if not legacy:
    hosts = ("viking-r.pp.ua",) if apex else infra.NGINX_HOSTS
    files[infra.NGINX_SOURCE] = ("".join(f"server_name {host};\n" for host in hosts for _ in range(2))
                                + "# " + value + "\n").encode()
  manifest = {"kind": "infra", "release": release, "revision": revision,
              "files": [{"source": source, "scope": scope, "target": target,
                         "mode": mode, "sha256": infra.sha(files[source])}
                        for source, scope, target, mode in mappings]}
  if tamper:
    manifest["files"][0]["target"] = "/etc/passwd"
  files["infra-manifest.json"] = json.dumps(manifest).encode()
  raw = io.BytesIO()
  with tarfile.open(fileobj=raw, mode="w:") as tar:
    for name, data in files.items():
      member = tarfile.TarInfo(name)
      member.size = len(data)
      tar.addfile(member, io.BytesIO(data))
    if extra:
      tar.addfile(extra)
  data = gzip.compress(raw.getvalue())
  return {"kind": "infra", "release": release, "revision": revision, "sha256": infra.sha(data)}, data


def local_read(path, mode):
  info = path.lstat()
  if not stat.S_ISREG(info.st_mode) or stat.S_IMODE(info.st_mode) != mode:
    raise infra.engine.Refusal("Unsafe fixture file")
  return path.read_bytes()


def local_write(path, data, mode):
  path.write_bytes(data)
  path.chmod(mode)


class RuntimeMaintenanceTest(unittest.TestCase):
  def test_infra_operations_remain_available_without_compatible_node(self):
    with patch.object(infra.engine, "verify_platform") as platform_check, \
         patch.object(infra.engine, "verify_host", side_effect=infra.engine.Refusal("Node mismatch")) as runtime:
      for scope in ("operator", "nginx", "backup", "prometheus", "backup-monitoring", "offsite-backup"):
        infra.verify_infra_host(scope, "install")
      infra.verify_infra_host("production", "status")
      self.assertEqual(platform_check.call_count, 7)
      runtime.assert_not_called()
      with self.assertRaisesRegex(infra.engine.Refusal, "Node mismatch"):
        infra.verify_infra_host("production", "install")

  def test_legacy_engine_can_be_upgraded_without_invoking_its_old_node_guard(self):
    legacy = types.SimpleNamespace(Refusal=infra.engine.Refusal, verify_host=lambda *_: self.fail("Old exact runtime guard invoked"))
    with patch.object(infra, "engine", legacy), \
         patch.object(infra.os, "geteuid", return_value=0), \
         patch.object(infra.platform, "system", return_value="Linux"), \
         patch.object(infra.platform, "machine", return_value="x86_64"), \
         patch.object(infra.platform, "libc_ver", return_value=("glibc", "2.39")), \
         patch.object(infra.Path, "read_text", return_value="systemd\n"):
      infra.verify_infra_host("operator", "install")
      with patch.object(infra.os, "geteuid", return_value=1000):
        with self.assertRaisesRegex(infra.engine.Refusal, "root"):
          infra.verify_infra_host("operator", "install")


class InfraRevisionTest(unittest.TestCase):
  def setUp(self):
    temp = tempfile.TemporaryDirectory()
    self.addCleanup(temp.cleanup)
    self.root = Path(temp.name)
    for mock in [patch.object(infra.engine, "protected_dir"), patch.object(infra, "read_protected", local_read),
                 patch.object(infra, "write_atomic", local_write)]:
      mock.start()
      self.addCleanup(mock.stop)
    (self.root / "revisions").mkdir()
    self.addCleanup(self.make_writable)
    self.one = bundle("a"*40, "one")
    self.two = bundle("b"*40, "two")
    self.state = {"NeedDaemonReload": "no", "ActiveState": "active"}
    self.lifecycle = infra.Revisions("staging", self.root, validate=lambda *_: None,
                                    system=lambda: self.state, write=local_write)
    self.lifecycle.targets = [
      (source, self.root / Path(target).name, mode)
      for source, target, mode in self.lifecycle.targets
    ]
    one = infra.parse_bundle(self.one[1], self.one[0])
    for source, target, mode in self.lifecycle.targets:
      local_write(target, one[source], mode)

  def make_writable(self):
    for path in self.root.rglob("*"):
      if path.is_dir():
        path.chmod(0o700)

  def install(self, bundle, check=False):
    meta, data = bundle
    return self.lifecycle.install(meta, data, infra.parse_bundle(data, meta), check)

  def test_adoption_check_update_idempotency_rollback_and_scope(self):
    self.assertTrue(self.install(self.one, True)["adoption"])
    self.assertFalse(self.lifecycle.current.exists())
    self.install(self.one)
    self.assertFalse(self.lifecycle.status()["drift"])
    result = self.install(self.two, True)
    self.assertTrue(result["daemonReloadRequired"])
    self.assertTrue(result["restartReviewRequired"])
    self.assertEqual(len(result["changed"]), 2)
    self.install(self.two)
    self.assertEqual(self.install(self.two)["changed"], [])
    self.state["NeedDaemonReload"] = "yes"
    self.assertTrue(self.lifecycle.status()["daemonReloadRequired"])
    self.lifecycle.rollback("a"*40, False)
    self.assertEqual(self.lifecycle.active(), "a"*40)
    self.assertFalse(self.lifecycle.status()["drift"])

  def test_drift_prevents_install_or_rollback(self):
    self.install(self.one)
    self.lifecycle.targets[0][1].write_text("manual edit")
    self.assertTrue(self.lifecycle.status()["drift"])
    with self.assertRaisesRegex(infra.engine.Refusal, "drift"):
      self.install(self.two)
    self.assertEqual(self.lifecycle.active(), "a"*40)

  def test_partial_failure_restores_previous(self):
    self.install(self.one)
    failed = False
    def fail_once(path, data, mode):
      nonlocal failed
      if path == self.lifecycle.targets[1][1] and not failed:
        failed = True
        raise OSError("simulated write error")
      local_write(path, data, mode)
    self.lifecycle.write = fail_once
    with self.assertRaises(OSError):
      self.install(self.two)
    self.assertFalse(self.lifecycle.pending.exists())
    self.assertEqual(self.lifecycle.active(), "a"*40)
    self.assertFalse(self.lifecycle.status()["drift"])

  def test_interrupted_switch_recovery_and_drift_refusal(self):
    self.install(self.one)
    self.lifecycle.save(*self.two)
    local_write(self.lifecycle.pending, infra.json_bytes({"previous": "a"*40, "target": "b"*40}), 0o600)
    source, path, mode = self.lifecycle.targets[0]
    entries = infra.parse_bundle(self.two[1], self.two[0])
    local_write(path, b"unknown", mode)
    with self.assertRaisesRegex(infra.engine.Refusal, "recovery drift"):
      self.lifecycle.recover()
    local_write(path, entries[source], mode)
    self.lifecycle.recover()
    self.assertFalse(self.lifecycle.status()["drift"])
    self.assertFalse(self.lifecycle.pending.exists())

  def test_invalid_config_refuses_before_writes(self):
    self.install(self.one)
    self.lifecycle.validate = lambda *_: (_ for _ in ()).throw(infra.engine.Refusal("invalid unit"))
    with self.assertRaisesRegex(infra.engine.Refusal, "invalid unit"):
      self.install(self.two)
    self.assertEqual(self.lifecycle.active(), "a"*40)
    self.assertFalse(self.lifecycle.status()["drift"])

  def test_bad_archive_manifest_symlinks_and_checksum(self):
    with self.assertRaisesRegex(infra.engine.Refusal, "checksum"):
      infra.parse_bundle(self.one[1] + b"x", self.one[0])
    meta, data = bundle("a"*40, "one", tamper=True)
    with self.assertRaisesRegex(infra.engine.Refusal, "manifest"):
      infra.parse_bundle(data, meta)
    member = tarfile.TarInfo("infra/escape")
    member.type = tarfile.SYMTYPE
    member.linkname = "/etc/passwd"
    meta, data = bundle("a"*40, "one", extra=member)
    with self.assertRaisesRegex(infra.engine.Refusal, "entry"):
      infra.parse_bundle(data, meta)


  def test_legacy_artifact_still_adopts_and_rolls_back_existing_scope(self):
    legacy = bundle("c"*40, "legacy", legacy=True)
    entries = infra.parse_bundle(legacy[1], legacy[0])
    self.assertNotIn(infra.NGINX_SOURCE, entries)
    for source, target, mode in self.lifecycle.targets:
      local_write(target, entries[source], mode)
    self.install(legacy)
    self.install(self.two)
    self.lifecycle.rollback("c"*40, False)
    self.assertFalse(self.lifecycle.status()["drift"])


class NginxRevisionTest(unittest.TestCase):
  make_writable = InfraRevisionTest.make_writable
  install = InfraRevisionTest.install

  def setUp(self):
    temp = tempfile.TemporaryDirectory()
    self.addCleanup(temp.cleanup)
    self.root = Path(temp.name)
    for mock in [patch.object(infra.engine, "protected_dir"), patch.object(infra, "read_protected", local_read),
                 patch.object(infra, "write_atomic", local_write)]:
      mock.start()
      self.addCleanup(mock.stop)
    (self.root / "revisions").mkdir()
    self.addCleanup(self.make_writable)
    self.one = bundle("a"*40, "one")
    self.two = bundle("b"*40, "two")
    self.target = self.root / "site.conf"
    self.fail_combined = False
    self.lifecycle = infra.NginxRevisions(self.root, validate=lambda *_: None,
                                          dump=self.dump, write=local_write)
    self.lifecycle.targets = [(infra.NGINX_SOURCE, self.target, 0o644)]

  def dump(self):
    if not self.target.exists():
      return ""
    if self.fail_combined:
      raise infra.engine.Refusal("combined configuration invalid")
    return f"# configuration file {self.target}:\n" + self.target.read_text()

  def test_nginx_first_install_update_rollback(self):
    plan = self.install(self.one, True)
    self.assertTrue(plan["nginxReloadRequired"])
    self.assertFalse(self.target.exists())
    self.assertFalse(self.lifecycle.current.exists())
    self.install(self.one)
    self.assertTrue(self.lifecycle.status()["nginxConfigValid"])
    self.assertFalse(self.lifecycle.status()["drift"])
    self.assertFalse(self.install(self.one)["nginxReloadRequired"])
    self.install(self.two)
    self.lifecycle.rollback("a"*40, False)
    self.assertEqual(self.lifecycle.active(), "a"*40)
    self.assertFalse(self.lifecycle.status()["drift"])

  def test_nginx_disable_check_and_reinstall(self):
    self.install(self.one)
    self.assertEqual(self.lifecycle.disable(True)["status"], "planned")
    self.assertTrue(self.target.exists())
    self.assertEqual(self.lifecycle.disable(False)["status"], "disabled")
    self.assertFalse(self.target.exists())
    self.assertIsNone(self.lifecycle.active())
    self.assertTrue(self.lifecycle.status()["nginxConfigValid"])
    self.install(self.one)
    self.assertFalse(self.lifecycle.status()["drift"])

  def test_nginx_disable_interruption_recovery(self):
    self.install(self.one)
    local_write(self.lifecycle.pending, infra.json_bytes({"previous": "a"*40, "target": None}), 0o600)
    self.target.unlink()
    self.lifecycle.recover()
    self.assertTrue(self.target.exists())
    self.assertFalse(self.lifecycle.status()["drift"])

  def test_nginx_first_install_combined_failure_removes_only_candidate(self):
    self.fail_combined = True
    with self.assertRaisesRegex(infra.engine.Refusal, "combined configuration"):
      self.install(self.one)
    self.assertFalse(self.target.exists())
    self.assertFalse(self.lifecycle.current.exists())
    self.assertFalse(self.lifecycle.pending.exists())

  def test_nginx_refuses_existing_unmanaged_file_and_legacy(self):
    self.target.write_text("unmanaged")
    with self.assertRaisesRegex(infra.engine.Refusal, "unmanaged"):
      self.install(self.one)
    self.assertEqual(self.target.read_text(), "unmanaged")
    self.target.unlink()
    legacy = bundle("c"*40, "old", legacy=True)
    with self.assertRaisesRegex(infra.engine.Refusal, "predates"):
      self.install(legacy)

  def test_nginx_rejects_duplicate_domain(self):
    for host in infra.NGINX_HOSTS:
      self.lifecycle.dump = lambda: f"server_name {host};\n"
      with self.assertRaisesRegex(infra.engine.Refusal, "duplicate"):
        self.install(self.one)

  def test_nginx_apex_revision_cannot_be_reactivated(self):
    obsolete = bundle("c"*40, "obsolete", apex=True)
    self.lifecycle.save(*obsolete)
    with self.assertRaisesRegex(infra.engine.Refusal, "approved PFC subdomains"):
      self.install(obsolete)
    self.install(self.one)
    with self.assertRaisesRegex(infra.engine.Refusal, "approved PFC subdomains"):
      self.lifecycle.rollback("c"*40, False)
    self.assertEqual(self.lifecycle.active(), "a"*40)

  def test_nginx_allows_unrelated_apex_site(self):
    self.lifecycle.dump = lambda: self.dump() + "server_name viking-r.pp.ua;\n"
    self.install(self.one)
    self.assertFalse(self.lifecycle.status()["drift"])

  def test_nginx_recovery_after_initial_interruption(self):
    self.lifecycle.save(*self.one)
    entries = infra.parse_bundle(self.one[1], self.one[0])
    local_write(self.target, entries[infra.NGINX_SOURCE], 0o644)
    local_write(self.lifecycle.pending, infra.json_bytes({"previous": None, "target": "a"*40}), 0o600)
    self.lifecycle.recover()
    self.assertFalse(self.target.exists())
    self.assertFalse(self.lifecycle.pending.exists())


class BackupRevisionTest(unittest.TestCase):
  make_writable = InfraRevisionTest.make_writable
  install = InfraRevisionTest.install

  def setUp(self):
    temp = tempfile.TemporaryDirectory()
    self.addCleanup(temp.cleanup)
    self.root = Path(temp.name)
    for mock in [patch.object(infra.engine, "protected_dir"), patch.object(infra, "read_protected", local_read),
                 patch.object(infra, "write_atomic", local_write)]:
      mock.start()
      self.addCleanup(mock.stop)
    (self.root / "revisions").mkdir()
    self.addCleanup(self.make_writable)
    self.one = bundle("a"*40, "one")
    self.two = bundle("b"*40, "two")
    self.state = {"service": {"ActiveState": "inactive"}, "timer": {"ActiveState": "inactive"}}
    self.lifecycle = infra.BackupRevisions(self.root, validate=lambda *_: None,
                                           units=lambda: self.state, write=local_write)
    self.lifecycle.targets = [(source, self.root / Path(target).name, mode)
                               for source, target, mode in self.lifecycle.targets]

  def test_first_install_upgrade_rollback(self):
    plan = self.install(self.one, True)
    self.assertEqual(len(plan["changed"]), 4)
    self.assertTrue(plan["daemonReloadRequired"])
    self.assertIsNone(self.lifecycle.active())
    self.install(self.one)
    self.install(self.two)
    self.lifecycle.rollback("a"*40, False)
    self.assertFalse(self.lifecycle.status()["drift"])

  def test_refuse_active_timer_and_unmanaged_file(self):
    self.state["timer"]["ActiveState"] = "active"
    with self.assertRaisesRegex(infra.engine.Refusal, "Stop backup timer"):
      self.install(self.one)
    self.state["timer"]["ActiveState"] = "inactive"
    self.lifecycle.targets[0][1].write_text("unmanaged")
    with self.assertRaisesRegex(infra.engine.Refusal, "Unmanaged"):
      self.install(self.one)

  def test_old_nginx_archives_readable_but_cannot_install_backup(self):
    old = bundle("c"*40, "old", pre_backup=True)
    entries = infra.parse_bundle(old[1], old[0])
    self.assertIn(infra.NGINX_SOURCE, entries)
    self.assertNotIn(infra.BACKUP_SOURCE, entries)
    with self.assertRaisesRegex(infra.engine.Refusal, "predates backup"):
      self.install(old)

  def test_recover_partial_first_install(self):
    self.lifecycle.save(*self.one)
    entries = infra.parse_bundle(self.one[1], self.one[0])
    source, path, mode = self.lifecycle.targets[0]
    local_write(path, entries[source], mode)
    local_write(self.lifecycle.pending, infra.json_bytes({"previous": None, "target": "a"*40}), 0o600)
    self.lifecycle.recover()
    self.assertFalse(path.exists())
    self.assertIsNone(self.lifecycle.active())
    self.assertFalse(self.lifecycle.pending.exists())


class PrometheusLifecycleTest(unittest.TestCase):
  def setUp(self):
    temp = tempfile.TemporaryDirectory()
    self.addCleanup(temp.cleanup)
    self.root = Path(temp.name)
    (self.root / "revisions").mkdir()
    for mock in [patch.object(infra.engine, "protected_dir"),
                 patch.object(infra, "read_protected", local_read),
                 patch.object(infra, "write_atomic", local_write)]:
      mock.start()
      self.addCleanup(mock.stop)
    self.live_calls = []
    self.validations = []
    self.lifecycle = infra.PrometheusRevisions(
      self.root, validate=lambda entries, _: self.validations.append(entries),
      live=lambda: self.live_calls.append(True), write=local_write)
    self.lifecycle.targets = [(source, self.root / Path(target).name, mode)
                              for source, target, mode in self.lifecycle.targets]
    self.one = bundle("a"*40, "one")
    self.two = bundle("b"*40, "two")

  def install(self, item, check=False):
    meta, data = item
    return self.lifecycle.install(meta, data, infra.parse_bundle(data, meta), check)

  def test_full_lifecycle_and_noop(self):
    self.assertEqual(len(self.install(self.one, True)["changed"]), 2)
    self.assertFalse(self.lifecycle.current.exists())
    self.install(self.one)
    self.assertFalse(self.lifecycle.status()["drift"])
    self.assertEqual(self.install(self.one)["changed"], [])
    self.install(self.two)
    self.lifecycle.rollback("a"*40, False)
    self.assertEqual(self.lifecycle.active(), "a"*40)
    self.assertEqual(len(self.lifecycle.disable(True)["changed"]), 2)
    self.lifecycle.disable(False)
    self.assertIsNone(self.lifecycle.active())
    self.assertTrue(all(not path.exists() for _, path, _ in self.lifecycle.targets))
    self.assertFalse(self.lifecycle.status()["drift"])
    self.install(self.one)

  def test_refuses_unmanaged_drift_and_legacy(self):
    self.assertRaises(infra.engine.Refusal, self.install, bundle("c"*40, "old", pre_prometheus=True))
    source, path, mode = self.lifecycle.targets[0]
    local_write(path, b"other", mode)
    with self.assertRaisesRegex(infra.engine.Refusal, "drifted"):
      self.install(self.one)
    self.assertEqual(path.read_bytes(), b"other")

  def test_interrupted_first_install_recovers(self):
    meta, data = self.one
    entries = infra.parse_bundle(data, meta)
    self.lifecycle.save(meta, data)
    local_write(self.lifecycle.pending, infra.json_bytes({"previous": None, "target": meta["revision"]}), 0o600)
    source, path, mode = self.lifecycle.targets[0]
    local_write(path, entries[source], mode)
    self.lifecycle.recover()
    self.assertFalse(path.exists())
    self.assertFalse(self.lifecycle.pending.exists())

  def test_invalid_candidate_leaves_existing_state(self):
    self.install(self.one)
    def refuse(*_):
      raise infra.engine.Refusal("invalid config")
    self.lifecycle.validate = refuse
    with self.assertRaisesRegex(infra.engine.Refusal, "invalid config"):
      self.install(self.two)
    self.assertEqual(self.lifecycle.active(), "a"*40)
    self.assertFalse(self.lifecycle.pending.exists())


class BackupMonitoringLifecycleTest(PrometheusLifecycleTest):
  def setUp(self):
    super().setUp()
    self.state = {unit: {"ActiveState": "inactive", "UnitFileState": "disabled",
                        "NeedDaemonReload": "no"} for unit in infra.MONITOR_UNITS}
    @contextlib.contextmanager
    def local_directory(path):
      fd = os.open(path.parent, os.O_DIRECTORY | os.O_NOFOLLOW)
      try:
        yield fd, lambda: None
      finally:
        os.close(fd)

    def local_output(path, directory):
      if not os.path.lexists(path):
        return False
      local_read(path, 0o644)
      return True

    for mock in (patch.object(infra, "output_directory", local_directory),
                 patch.object(infra, "output_present", local_output)):
      mock.start()
      self.addCleanup(mock.stop)
    self.lifecycle = infra.BackupMonitoringRevisions(
      self.root, validate=lambda entries, _: self.validations.append(entries),
      live=lambda: self.live_calls.append(True), write=local_write,
      units=lambda: self.state, output=self.root / "pfc_backup.prom")
    self.lifecycle.targets = [(source, self.root / Path(target).name, mode)
                              for source, target, mode in self.lifecycle.targets]

  def test_full_lifecycle_and_noop(self):
    self.assertEqual(len(self.install(self.one, True)["changed"]), 4)
    self.install(self.one)
    self.assertFalse(self.lifecycle.status()["drift"])
    self.assertEqual(self.install(self.one)["changed"], [])
    self.install(self.two)
    self.lifecycle.rollback("a"*40, False)
    self.assertEqual(self.lifecycle.active(), "a"*40)
    self.lifecycle.output.write_text("test metrics")
    self.lifecycle.output.chmod(0o644)
    self.assertEqual(len(self.lifecycle.disable(True)["changed"]), 5)
    self.assertTrue(self.lifecycle.output.exists())
    self.lifecycle.disable(False)
    self.assertFalse(self.lifecycle.output.exists())
    self.assertIsNone(self.lifecycle.active())
    self.assertTrue(all(not path.exists() for _, path, _ in self.lifecycle.targets))
    self.assertFalse(self.lifecycle.status()["drift"])

  def test_timer_guard_and_historical_bundle(self):
    meta, data = bundle("c"*40, "old", pre_monitor=True)
    self.assertIn(infra.PROMETHEUS_RULE, infra.parse_bundle(data, meta))
    self.assertRaises(infra.engine.Refusal, self.install, (meta, data))
    self.install(self.one)
    self.state[infra.MONITOR_UNITS[1]]["ActiveState"] = "active"
    self.assertRaises(infra.engine.Refusal, self.install, self.two)
    self.assertRaises(infra.engine.Refusal, self.lifecycle.disable, False)
    self.state[infra.MONITOR_UNITS[1]]["ActiveState"] = "inactive"
    self.state[infra.MONITOR_UNITS[1]]["UnitFileState"] = "enabled"
    self.assertRaises(infra.engine.Refusal, self.lifecycle.disable, False)
    self.assertEqual(self.lifecycle.active(), "a"*40)


class OffsiteLifecycleTest(BackupMonitoringLifecycleTest):
  def setUp(self):
    super().setUp()
    self.state = {unit: {"ActiveState": "inactive", "UnitFileState": "disabled",
                        "NeedDaemonReload": "no"} for unit in infra.OFFSITE_UNITS}
    self.lifecycle = infra.BackupMonitoringRevisions(
      self.root, validate=lambda entries, _: self.validations.append(entries),
      live=lambda: self.live_calls.append(True), write=local_write,
      units=lambda: self.state, output=self.root / "pfc_offsite_backup.prom", scope="offsite-backup")
    self.lifecycle.targets = [(source, self.root / Path(target).name, mode)
                              for source, target, mode in self.lifecycle.targets]

  def test_full_lifecycle_and_noop(self):
    preserved = self.root / "restic-password"
    preserved.write_bytes(b"synthetic fixture")
    peer = self.root / "pfc_backup.prom"
    peer.write_bytes(b"peer")
    self.assertEqual(len(self.install(self.one, True)["changed"]), 7)
    self.install(self.one)
    self.assertFalse(self.lifecycle.status()["drift"])
    self.assertEqual(self.install(self.one)["changed"], [])
    self.install(self.two)
    self.lifecycle.rollback("a"*40, False)
    self.lifecycle.output.write_text("synthetic")
    self.lifecycle.output.chmod(0o644)
    self.assertEqual(len(self.lifecycle.disable(True)["changed"]), 8)
    self.lifecycle.disable(False)
    self.assertIsNone(self.lifecycle.active())
    self.assertFalse(self.lifecycle.output.exists())
    self.assertEqual(preserved.read_bytes(), b"synthetic fixture")
    self.assertEqual(peer.read_bytes(), b"peer")
    self.assertFalse(self.lifecycle.status()["drift"])

  def test_timer_guard_and_historical_bundle(self):
    meta, data = bundle("c"*40, "old", pre_offsite=True)
    entries = infra.parse_bundle(data, meta)
    self.assertIn(infra.MONITOR_SOURCE, entries)
    self.assertNotIn(infra.OFFSITE_SOURCE, entries)
    self.assertRaises(infra.engine.Refusal, self.install, (meta, data))
    self.install(self.one)
    for timer in (infra.OFFSITE_UNITS[1], infra.OFFSITE_UNITS[3]):
      self.state[timer]["ActiveState"] = "active"
      self.assertRaises(infra.engine.Refusal, self.install, self.two)
      self.state[timer]["ActiveState"] = "inactive"
      self.state[timer]["UnitFileState"] = "enabled"
      self.assertRaises(infra.engine.Refusal, self.lifecycle.disable, False)
      self.state[timer]["UnitFileState"] = "disabled"
    self.assertEqual(self.lifecycle.active(), "a"*40)


class BackupMonitoringDirectoryTest(unittest.TestCase):
  def test_owned_parent_and_replacement_refusal(self):
    with tempfile.TemporaryDirectory() as temp:
      parent = Path(temp) / "prometheus"
      parent.mkdir(mode=0o755)
      leaf = parent / "node-exporter"
      leaf.mkdir(mode=0o755)
      output = leaf / "pfc_backup.prom"
      original_fstat = os.fstat
      parent_owner = 12345

      def fstat(fd):
        info = original_fstat(fd)
        path = Path(os.readlink(f"/proc/self/fd/{fd}"))
        owner = parent_owner if path == parent else 0
        return types.SimpleNamespace(st_uid=owner, st_gid=owner, st_mode=info.st_mode,
                                     st_dev=info.st_dev, st_ino=info.st_ino)

      with patch.object(infra.engine, "protected_dir"), \
           patch.object(infra.pwd, "getpwnam", return_value=types.SimpleNamespace(pw_uid=12345, pw_gid=12345)), \
           patch.object(infra.os, "fstat", side_effect=fstat):
        with patch.object(infra.pwd, "getpwnam", side_effect=KeyError("prometheus")) as lookup:
          with self.assertRaisesRegex(infra.engine.Refusal, "Missing Prometheus account"):
            with infra.output_directory(output):
              self.fail("Untrusted parent accepted")
          parent_owner = 0
          lookup.reset_mock()
          with infra.output_directory(output) as (fd, _):
            self.assertFalse(infra.output_present(output, fd))
          lookup.assert_not_called()
        parent_owner = 12345
        with infra.output_directory(output) as (fd, _):
          self.assertFalse(infra.output_present(output, fd))
          outside = Path(temp) / "outside"
          outside.write_text("unrelated")
          output.symlink_to(outside)
          with self.assertRaises(infra.engine.Refusal):
            infra.output_present(output, fd)
          self.assertEqual(outside.read_text(), "unrelated")
          output.unlink()
        with self.assertRaises(infra.engine.Refusal):
          with infra.output_directory(output) as (_, attached):
            leaf.rename(parent / "old")
            leaf.mkdir()
            attached()
        leaf.chmod(0o777)
        with self.assertRaises(infra.engine.Refusal):
          with infra.output_directory(output):
            self.fail("Writable directory accepted")


if __name__ == "__main__":
  unittest.main()
