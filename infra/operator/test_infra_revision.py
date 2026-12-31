"""Isolated infrastructure revision tests; no actual root or systemd actions."""
import contextlib
import gzip
import importlib.util
import io
import json
import os
import re
import subprocess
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


def bundle(revision, value, extra=None, tamper=False, legacy=False, apex=False, pre_backup=False, pre_prometheus=False, pre_monitor=False, combined=False, pre_alloy=False, omit_alloy=None):
  release = "2026-12-08T00-00-00-000Z_" + revision[:12]
  mappings = (infra.LEGACY_MAPPINGS if legacy else
              infra.NGINX_MAPPINGS if pre_backup else
              infra.BACKUP_MAPPINGS if pre_prometheus else
              infra.PROMETHEUS_MAPPINGS if pre_monitor else
              infra.COMBINED_MONITOR_MAPPINGS if combined else
              infra.SPLIT_MONITOR_MAPPINGS if pre_alloy else infra.MAPPINGS)
  if omit_alloy:
    mappings = [item for item in mappings if item[0] != omit_alloy]
  files = {name: (name + value).encode() for name, _, _, _ in mappings}
  if any(source in files for source, _, _, _ in infra.ALLOY_MAPPINGS):
    files["infra/operator/infra-revision.py"] += b"\nALLOY_MAPPINGS = []\n"
  if not legacy:
    if pre_backup or pre_prometheus or pre_monitor or combined:
      hosts = ("viking-r.pp.ua",) if apex else infra.NGINX_HOSTS
      files[infra.NGINX_SOURCE] = ("".join(f"server_name {host};\n" for host in hosts for _ in range(2))
                                  + "# " + value + "\n").encode()
    else:
      prod_hosts = ("viking-r.pp.ua",) if apex else infra.NGINX_SCOPE_HOSTS["nginx-production"]
      files[infra.NGINX_SOURCE] = ("".join(f"server_name {host};\n" for host in prod_hosts for _ in range(2))
                                  + "# " + value + "\n").encode()
      staging_hosts = infra.NGINX_SCOPE_HOSTS["nginx-staging"]
      files[infra.NGINX_STAGING_SOURCE] = ("".join(f"server_name {host};\n" for host in staging_hosts for _ in range(2))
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
      for scope in ("operator", "nginx-production", "nginx-staging", "backup", "prometheus-production", "prometheus-staging", "backup-monitoring"):
        infra.verify_infra_host(scope, "install")
      infra.verify_infra_host("production", "status")
      infra.verify_infra_host("nginx-migrate", "migrate")
      self.assertEqual(platform_check.call_count, 9)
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
    self.lifecycle = infra.NginxRevisions(self.root, scope="nginx-production", validate=lambda *_: None,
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
    for host in infra.NGINX_SCOPE_HOSTS["nginx-production"]:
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
      live=lambda: self.live_calls.append(True), write=local_write, scope="prometheus-production")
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


class IndependentLifecycleAndMigrationTest(unittest.TestCase):
  make_writable = InfraRevisionTest.make_writable

  def setUp(self):
    temp = tempfile.TemporaryDirectory()
    self.addCleanup(temp.cleanup)
    self.root = Path(temp.name)
    for mock in [patch.object(infra.engine, "protected_dir"), patch.object(infra, "read_protected", local_read),
                 patch.object(infra, "write_atomic", local_write)]:
      mock.start()
      self.addCleanup(mock.stop)
    root_patch = patch.object(infra, "PFC_ROOT", self.root)
    root_patch.start()
    self.addCleanup(root_patch.stop)
    self.addCleanup(self.make_writable)
    self.prod_nginx = self.root / "production/infra/nginx"
    self.staging_nginx = self.root / "staging/infra/nginx"
    self.prod_prom = self.root / "production/infra/prometheus"
    self.staging_prom = self.root / "staging/infra/prometheus"
    for d in (self.prod_nginx, self.staging_nginx, self.prod_prom, self.staging_prom):
      (d / "revisions").mkdir(parents=True)
    self.nginx_dir = self.root / "sites-enabled"
    self.scrape_dir = self.root / "scrape.d"
    self.rules_dir = self.root / "rules"
    for d in (self.nginx_dir, self.scrape_dir, self.rules_dir):
      d.mkdir()
    self.combined = bundle("c"*40, "combined", combined=True)
    self.split = bundle("d"*40, "split")

  def test_production_only_and_staging_only_nginx_prometheus(self):
    # Production-only: staging absent and not required.
    prod_target = self.nginx_dir / "pfc-production.conf"
    staging_target = self.nginx_dir / "pfc-staging.conf"
    def dump():
      parts = []
      for p in (prod_target, staging_target):
        if p.exists():
          parts.append(f"# configuration file {p}:\n" + p.read_text())
      return "\n".join(parts)
    prod_n = infra.NginxRevisions(self.prod_nginx, scope="nginx-production", validate=lambda *_: None, dump=dump, write=local_write)
    prod_n.targets = [(infra.NGINX_SOURCE, prod_target, 0o644)]
    meta, data = self.split
    entries = infra.parse_bundle(data, meta)
    prod_n.install(meta, data, entries, False)
    self.assertTrue(prod_target.exists())
    self.assertFalse(staging_target.exists())
    self.assertFalse(prod_n.status()["drift"])

    # Staging-only: production absent and not required.
    prod_n.disable(False)
    self.assertFalse(prod_target.exists())
    staging_n = infra.NginxRevisions(self.staging_nginx, scope="nginx-staging", validate=lambda *_: None, dump=dump, write=local_write)
    staging_n.targets = [(infra.NGINX_STAGING_SOURCE, staging_target, 0o644)]
    staging_n.install(meta, data, entries, False)
    self.assertTrue(staging_target.exists())
    self.assertFalse(prod_target.exists())
    self.assertFalse(staging_n.status()["drift"])

    # Both environments coexist independently (Nginx & Prometheus).
    prod_n.install(meta, data, entries, False)
    self.assertTrue(prod_target.exists() and staging_target.exists())
    self.assertFalse(prod_n.status()["drift"])
    self.assertFalse(staging_n.status()["drift"])

    prod_scrape = self.scrape_dir / "pfc-production.yml"
    staging_scrape = self.scrape_dir / "pfc-staging.yml"
    rule_target = self.rules_dir / "57-pfc-web.yml"
    prod_p = infra.PrometheusRevisions(self.prod_prom, validate=lambda *_: None, live=lambda: None, write=local_write, scope="prometheus-production")
    prod_p.targets = [(infra.PROMETHEUS_PROD_SCRAPE, prod_scrape, 0o644), (infra.PROMETHEUS_RULE, rule_target, 0o644)]
    staging_p = infra.PrometheusRevisions(self.staging_prom, validate=lambda *_: None, live=lambda: None, write=local_write, scope="prometheus-staging")
    staging_p.targets = [(infra.PROMETHEUS_STAGING_SCRAPE, staging_scrape, 0o644)]
    prod_p.install(meta, data, entries, False)
    self.assertTrue(prod_scrape.exists() and rule_target.exists() and not staging_scrape.exists())
    self.assertFalse(prod_p.status()["drift"])
    staging_p.install(meta, data, entries, False)
    self.assertTrue(staging_scrape.exists())
    self.assertFalse(staging_p.status()["drift"])

  def test_nginx_legacy_migration_and_recovery(self):
    prod_target = self.nginx_dir / "pfc-production.conf"
    staging_target = self.nginx_dir / "pfc-staging.conf"
    def dump():
      parts = []
      for p in (prod_target, staging_target):
        if p.exists():
          parts.append(f"# configuration file {p}:\n" + p.read_text())
      return "\n".join(parts)
    c_meta, c_data = self.combined
    c_entries = infra.parse_bundle(c_data, c_meta)
    legacy = infra.NginxRevisions(self.prod_nginx, scope="nginx", validate=lambda *_: None, dump=dump, write=local_write)
    legacy.targets = [(infra.NGINX_SOURCE, prod_target, 0o644)]
    legacy.install(c_meta, c_data, c_entries, False)

    # Split manager sees migrationRequired and refuses direct install before migrate.
    prod_n = infra.NginxRevisions(self.prod_nginx, scope="nginx-production", validate=lambda *_: None, dump=dump, write=local_write)
    prod_n.targets = [(infra.NGINX_SOURCE, prod_target, 0o644)]
    self.assertTrue(prod_n.status()["migrationRequired"])
    self.assertFalse(prod_n.status()["drift"])
    s_meta, s_data = self.split
    s_entries = infra.parse_bundle(s_data, s_meta)
    with self.assertRaisesRegex(infra.engine.Refusal, "migrate"):
      prod_n.install(s_meta, s_data, s_entries, False)

    with patch.object(infra, "NGINX_TARGET", str(prod_target)), \
         patch.object(infra, "NGINX_STAGING_TARGET", str(staging_target)), \
         patch.object(infra, "MAPPINGS", [
           (src, sc, str(prod_target if tgt == "/etc/nginx/sites-enabled/pfc-production.conf"
                         else staging_target if tgt == "/etc/nginx/sites-enabled/pfc-staging.conf" else tgt), m)
           for src, sc, tgt, m in infra.MAPPINGS
         ]):
      s_meta, s_data = bundle("d"*40, "split")
      s_entries = infra.parse_bundle(s_data, s_meta)
      plan = infra.migrate_nginx(self.prod_nginx, self.staging_nginx, s_meta, s_data, s_entries, True,
                                 validate=lambda *_: None, dump=dump, write=local_write)
      self.assertEqual(plan["status"], "planned")
      self.assertFalse(staging_target.exists())
      res = infra.migrate_nginx(self.prod_nginx, self.staging_nginx, s_meta, s_data, s_entries, False,
                                validate=lambda *_: None, dump=dump, write=local_write)
      self.assertEqual(res["status"], "migrated")
      self.assertTrue(prod_target.exists() and staging_target.exists())
      self.assertEqual(prod_n.active(), s_meta["revision"])

      # Interrupted migration places pending in both scopes and recovers back to legacy combined.
      pending_payload = infra.json_bytes({"previous": c_meta["revision"], "target": s_meta["revision"], "migration": "nginx", "stagingIncluded": True})
      local_write(self.prod_nginx / "pending.json", pending_payload, 0o600)
      local_write(self.staging_nginx / "pending.json", pending_payload, 0o600)
      with self.assertRaisesRegex(infra.engine.Refusal, "recover"):
        infra.NginxRevisions(self.staging_nginx, scope="nginx-staging", validate=lambda *_: None, dump=dump, write=local_write).plan(s_meta, s_entries)
      rec = infra.recover_nginx_migration(self.prod_nginx, self.staging_nginx, validate=lambda *_: None, dump=dump, write=local_write)
      self.assertEqual(rec["status"], "recovered")
      self.assertFalse(staging_target.exists())
      self.assertFalse((self.staging_nginx / "pending.json").exists())
      self.assertEqual(prod_target.read_bytes(), c_entries[infra.NGINX_SOURCE])
      self.assertEqual(prod_n.active(), c_meta["revision"])

  def test_prometheus_legacy_migration_and_recovery(self):
    legacy_scrape = self.scrape_dir / "pfc.yml"
    prod_scrape = self.scrape_dir / "pfc-production.yml"
    staging_scrape = self.scrape_dir / "pfc-staging.yml"
    rule_target = self.rules_dir / "57-pfc-web.yml"
    c_meta, c_data = self.combined
    c_entries = infra.parse_bundle(c_data, c_meta)
    legacy = infra.PrometheusRevisions(self.prod_prom, validate=lambda *_: None, live=lambda: None, write=local_write, scope="prometheus")
    legacy.targets = [(infra.PROMETHEUS_SCRAPE, legacy_scrape, 0o644), (infra.PROMETHEUS_RULE, rule_target, 0o644)]
    legacy.install(c_meta, c_data, c_entries, False)

    s_meta, s_data = self.split
    s_entries = infra.parse_bundle(s_data, s_meta)
    with patch.object(infra, "PROMETHEUS_SCRAPE_TARGET", str(legacy_scrape)), \
         patch.object(infra, "PROMETHEUS_PROD_SCRAPE_TARGET", str(prod_scrape)), \
         patch.object(infra, "PROMETHEUS_STAGING_SCRAPE_TARGET", str(staging_scrape)), \
         patch.object(infra, "PROMETHEUS_RULE_TARGET", str(rule_target)), \
         patch.object(infra, "MAPPINGS", [
           (src, sc, str(prod_scrape if tgt == "/etc/prometheus/scrape.d/pfc-production.yml"
                         else staging_scrape if tgt == "/etc/prometheus/scrape.d/pfc-staging.yml"
                         else rule_target if tgt == "/etc/prometheus/rules/57-pfc-web.yml" else tgt), m)
           for src, sc, tgt, m in infra.MAPPINGS
         ]):
      s_meta, s_data = bundle("d"*40, "split")
      s_entries = infra.parse_bundle(s_data, s_meta)
      # F06: legacy Prometheus status reports migrationRequired without spurious drift.
      legacy_prod_view = infra.PrometheusRevisions(self.prod_prom, validate=lambda *_: None, live=lambda: None, write=local_write, scope="prometheus-production")
      st = legacy_prod_view.status()
      self.assertFalse(st["drift"])
      self.assertTrue(st["migrationRequired"])
      self.assertTrue(st["prometheusConfigValid"])

      # F04: staging install is blocked while legacy combined pfc.yml exists.
      staging_p = infra.PrometheusRevisions(self.staging_prom, validate=lambda *_: None, live=lambda: None, write=local_write, scope="prometheus-staging")
      with self.assertRaisesRegex(infra.engine.Refusal, "migrate"):
        staging_p.plan(s_meta, s_entries)

      plan = infra.migrate_prometheus(self.prod_prom, self.staging_prom, s_meta, s_data, s_entries, True,
                                      validate=lambda *_: None, live=lambda: None, write=local_write)
      self.assertEqual(plan["status"], "planned")
      self.assertTrue(legacy_scrape.exists())
      res = infra.migrate_prometheus(self.prod_prom, self.staging_prom, s_meta, s_data, s_entries, False,
                                     validate=lambda *_: None, live=lambda: None, write=local_write)
      self.assertEqual(res["status"], "migrated")
      self.assertFalse(legacy_scrape.exists())
      self.assertTrue(prod_scrape.exists() and staging_scrape.exists() and rule_target.exists())

      # Interrupted migration places pending in both scopes and recovers back to legacy combined.
      pending_payload = infra.json_bytes({"previous": c_meta["revision"], "target": s_meta["revision"], "migration": "prometheus", "stagingIncluded": True})
      local_write(self.prod_prom / "pending.json", pending_payload, 0o600)
      local_write(self.staging_prom / "pending.json", pending_payload, 0o600)
      rec = infra.recover_prometheus_migration(self.prod_prom, self.staging_prom, validate=lambda *_: None, live=lambda: None, write=local_write)
      self.assertEqual(rec["status"], "recovered")
      self.assertTrue(legacy_scrape.exists())
      self.assertFalse(prod_scrape.exists() or staging_scrape.exists())
      self.assertFalse((self.staging_prom / "pending.json").exists())

  def test_production_only_legacy_migration_with_absent_staging(self):
    # F05: production-only host without staging directories migrates without creating staging.
    prod_target = self.nginx_dir / "pfc-production.conf"
    staging_target = self.nginx_dir / "pfc-staging.conf"
    absent_staging_nginx = self.root / "absent-staging/infra/nginx"
    def dump():
      parts = []
      for p in (prod_target, staging_target):
        if p.exists():
          parts.append(f"# configuration file {p}:\n" + p.read_text())
      return "\n".join(parts)
    c_meta, c_data = self.combined
    c_entries = infra.parse_bundle(c_data, c_meta)
    legacy = infra.NginxRevisions(self.prod_nginx, scope="nginx", validate=lambda *_: None, dump=dump, write=local_write)
    legacy.targets = [(infra.NGINX_SOURCE, prod_target, 0o644)]
    legacy.install(c_meta, c_data, c_entries, False)

    s_meta, s_data = self.split
    s_entries = infra.parse_bundle(s_data, s_meta)
    with patch.object(infra, "NGINX_TARGET", str(prod_target)), \
         patch.object(infra, "NGINX_STAGING_TARGET", str(staging_target)), \
         patch.object(infra, "MAPPINGS", [
           (src, sc, str(prod_target if tgt == "/etc/nginx/sites-enabled/pfc-production.conf"
                         else staging_target if tgt == "/etc/nginx/sites-enabled/pfc-staging.conf" else tgt), m)
           for src, sc, tgt, m in infra.MAPPINGS
         ]):
      s_meta, s_data = bundle("d"*40, "split")
      s_entries = infra.parse_bundle(s_data, s_meta)
      res = infra.migrate_nginx(self.prod_nginx, absent_staging_nginx, s_meta, s_data, s_entries, False,
                                validate=lambda *_: None, dump=dump, write=local_write)
      self.assertFalse(res["stagingIncluded"])
      self.assertTrue(prod_target.exists())
      self.assertFalse(staging_target.exists())
      self.assertFalse(absent_staging_nginx.exists())

  def test_absent_scope_cli_status_without_creating_state(self):
    # Real directory existence/mode checks; simulate root ownership only.
    # Keep actual missing-directory exceptions rather than mocking them away.
    def protected(path):
      for part in (path, *path.parents):
        info = part.lstat()
        if not stat.S_ISDIR(info.st_mode):
          raise infra.engine.Refusal("Untrusted deployment directory")
        if part.is_relative_to(self.root) and info.st_mode & 0o022:
          raise infra.engine.Refusal("Untrusted deployment directory")
    prod_target = self.nginx_dir / "pfc-production.conf"
    stage_target = self.nginx_dir / "pfc-staging.conf"
    prod_scrape = self.scrape_dir / "pfc-production.yml"
    stage_scrape = self.scrape_dir / "pfc-staging.yml"
    legacy_scrape = self.scrape_dir / "pfc.yml"
    rule = self.rules_dir / "57-pfc-web.yml"
    def dump():
      return "\n".join(f"# configuration file {path}:\n" + path.read_text()
                       for path in (prod_target, stage_target) if path.exists())
    original_nginx = infra.NginxRevisions
    original_prom = infra.PrometheusRevisions
    def nginx(root, scope, **kwargs):
      instance = original_nginx(root, scope, validate=lambda *_: None, dump=dump, write=local_write, **kwargs)
      instance.targets = [(infra.NGINX_SCOPE_SOURCES[scope], prod_target if scope.endswith("production") else stage_target, 0o644)]
      return instance
    def prometheus(root, scope, **kwargs):
      instance = original_prom(root, scope=scope, validate=lambda *_: None, live=lambda: None, write=local_write, **kwargs)
      instance.targets = ([(infra.PROMETHEUS_PROD_SCRAPE, prod_scrape, 0o644), (infra.PROMETHEUS_RULE, rule, 0o644)]
                          if scope.endswith("production") else [(infra.PROMETHEUS_STAGING_SCRAPE, stage_scrape, 0o644)])
      return instance
    def status(kind, environment):
      output = io.StringIO()
      with patch.object(sys, "argv", ["pfc-infra", "status", "--scope=" + kind, "--environment=" + environment]), contextlib.redirect_stdout(output):
        code = infra.main()
      return code, json.loads(output.getvalue())
    with patch.object(infra.engine, "protected_dir", side_effect=protected), \
         patch.object(infra, "NginxRevisions", side_effect=nginx), \
         patch.object(infra, "PrometheusRevisions", side_effect=prometheus), \
         patch.object(infra, "PROMETHEUS_SCRAPE_TARGET", str(legacy_scrape)), \
         patch.object(infra, "INFRA_LOCK", self.root / "infra.lock"), \
         patch.object(infra, "PROMETHEUS_LOCK", self.root / "prometheus.lock"), \
         patch.object(infra, "verify_infra_host"):
      for env in ("production", "staging"):
        for kind in ("nginx", "prometheus"):
          root = self.root / env / "infra" / kind
          (root / "revisions").rmdir()
          root.rmdir()
          code, record = status(kind, env)
          self.assertEqual(code, 0)
          self.assertEqual((record["revision"], record["drift"], record["pending"]), (None, False, None))
          self.assertFalse(root.exists())
      self.assertFalse((self.root / "infra.lock").exists())
      self.assertFalse((self.root / "prometheus.lock").exists())
      meta, data = self.split
      entries = infra.parse_bundle(data, meta)
      for kind, manager in (("nginx", nginx), ("prometheus", prometheus)):
        stage_root = self.root / "staging/infra" / kind
        (stage_root / "revisions").mkdir(parents=True)
        stage = manager(stage_root, kind + "-staging")
        stage.install(meta, data, entries, False)
        self.assertEqual(status(kind, "production")[0], 0)
        self.assertEqual(status(kind, "staging")[0], 0)
        self.assertFalse((self.root / "production/infra" / kind).exists())
        stage.disable(False)
      local_write(prod_target, b"unmanaged", 0o644)
      self.assertEqual(status("nginx", "production")[0], 1)
      prod_target.unlink()
      local_write(legacy_scrape, b"unmanaged", 0o644)
      self.assertEqual(status("prometheus", "production")[0], 1)
      legacy_scrape.unlink()
      self.prod_nginx.mkdir()
      self.prod_nginx.chmod(0o777)
      with self.assertRaisesRegex(infra.engine.Refusal, "Untrusted deployment directory"):
        status("nginx", "production")
      self.prod_nginx.chmod(0o755)
      self.prod_nginx.rmdir()
      self.prod_nginx.symlink_to(self.nginx_dir, target_is_directory=True)
      with self.assertRaisesRegex(infra.engine.Refusal, "Untrusted deployment directory"):
        status("nginx", "production")
      self.prod_nginx.unlink()

  def test_has_staging_evidence_ignores_empty_directory(self):
    base = self.root / "evidence-srv/pfc"
    systemd_dir = self.root / "evidence-systemd"
    (base / "staging/infra/nginx/revisions").mkdir(parents=True)
    systemd_dir.mkdir(parents=True)
    self.assertFalse(infra.has_staging_evidence(base=base, systemd_dir=systemd_dir))
    (base / "staging/db").mkdir()
    self.assertFalse(infra.has_staging_evidence(base=base, systemd_dir=systemd_dir))
    (base / "staging/infra/revisions").mkdir()
    local_write(base / "staging/infra/current.json", b"{}", 0o600)
    with self.assertRaisesRegex(infra.engine.Refusal, "Invalid current record"):
      infra.has_staging_evidence(base=base, systemd_dir=systemd_dir)

  def test_staging_evidence_rejects_orphan_pointer_and_malformed_unit(self):
    base = self.root / "evidence-srv/pfc"
    systemd_dir = self.root / "evidence-systemd"
    releases = base / "staging/apps/web/releases"
    releases.mkdir(parents=True)
    systemd_dir.mkdir()
    unit = systemd_dir / "pfc-web-staging.service"
    current = releases.parent / "current"
    current.symlink_to("releases/missing")
    with self.assertRaisesRegex(infra.engine.Refusal, "missing service unit"):
      infra.has_staging_evidence(base, systemd_dir)
    local_write(unit, b"User=wrong\n", 0o644)
    with self.assertRaisesRegex(infra.engine.Refusal, "unit identity"):
      infra.has_staging_evidence(base, systemd_dir)
    local_write(unit, (Path(__file__).resolve().parents[1] / "systemd/pfc-web-staging.service").read_bytes(), 0o644)
    with self.assertRaises((infra.engine.Refusal, OSError)):
      infra.has_staging_evidence(base, systemd_dir)
    current.unlink()
    # A verified bootstrapped unit and release storage, without activation,
    # constitute installed Web infrastructure, even if the unit is stopped.
    self.assertTrue(infra.has_staging_evidence(base, systemd_dir))
    releases.rmdir()
    # Real existence must not be hidden by the common protected_dir fixture.
    with patch.object(infra.engine, "protected_dir", side_effect=lambda path: path.lstat()):
      with self.assertRaises(FileNotFoundError):
        infra.has_staging_evidence(base, systemd_dir)

  def test_real_interruption_points_during_nginx_and_prometheus_migration(self):
    prod_target = self.nginx_dir / "pfc-production.conf"
    staging_target = self.nginx_dir / "pfc-staging.conf"
    def dump():
      parts = []
      for p in (prod_target, staging_target):
        if p.exists():
          parts.append(f"# configuration file {p}:\n" + p.read_text())
      return "\n".join(parts)
    c_meta, c_data = self.combined
    c_entries = infra.parse_bundle(c_data, c_meta)
    legacy_n = infra.NginxRevisions(self.prod_nginx, scope="nginx", validate=lambda *_: None, dump=dump, write=local_write)
    legacy_n.targets = [(infra.NGINX_SOURCE, prod_target, 0o644)]
    legacy_n.install(c_meta, c_data, c_entries, False)

    s_meta, s_data = self.split
    s_entries = infra.parse_bundle(s_data, s_meta)
    with patch.object(infra, "NGINX_TARGET", str(prod_target)), \
         patch.object(infra, "NGINX_STAGING_TARGET", str(staging_target)), \
         patch.object(infra, "MAPPINGS", [
           (src, sc, str(prod_target if tgt == "/etc/nginx/sites-enabled/pfc-production.conf"
                         else staging_target if tgt == "/etc/nginx/sites-enabled/pfc-staging.conf" else tgt), m)
           for src, sc, tgt, m in infra.MAPPINGS
         ]):
      s_meta, s_data = bundle("d"*40, "split")
      s_entries = infra.parse_bundle(s_data, s_meta)
      # Interrupt right when committing staging.current (after prod.current was written).
      def fail_on_staging_current(path, data, mode):
        if path == self.staging_nginx / "current.json":
          raise OSError("simulated crash before staging commit")
        local_write(path, data, mode)
      with self.assertRaises(OSError):
        infra.migrate_nginx(self.prod_nginx, self.staging_nginx, s_meta, s_data, s_entries, False,
                            validate=lambda *_: None, dump=dump, write=fail_on_staging_current)
      self.assertFalse(staging_target.exists())
      self.assertFalse((self.staging_nginx / "current.json").exists())
      self.assertFalse((self.prod_nginx / "pending.json").exists())
      self.assertFalse((self.staging_nginx / "pending.json").exists())
      self.assertEqual(prod_target.read_bytes(), c_entries[infra.NGINX_SOURCE])
      self.assertEqual(legacy_n.active(), c_meta["revision"])

    # Real interruption during Prometheus migration after legacy pfc.yml is unlinked.
    legacy_scrape = self.scrape_dir / "pfc.yml"
    prod_scrape = self.scrape_dir / "pfc-production.yml"
    staging_scrape = self.scrape_dir / "pfc-staging.yml"
    rule_target = self.rules_dir / "57-pfc-web.yml"
    legacy_p = infra.PrometheusRevisions(self.prod_prom, validate=lambda *_: None, live=lambda: None, write=local_write, scope="prometheus")
    legacy_p.targets = [(infra.PROMETHEUS_SCRAPE, legacy_scrape, 0o644), (infra.PROMETHEUS_RULE, rule_target, 0o644)]
    legacy_p.install(c_meta, c_data, c_entries, False)
    with patch.object(infra, "PROMETHEUS_SCRAPE_TARGET", str(legacy_scrape)), \
         patch.object(infra, "PROMETHEUS_PROD_SCRAPE_TARGET", str(prod_scrape)), \
         patch.object(infra, "PROMETHEUS_STAGING_SCRAPE_TARGET", str(staging_scrape)), \
         patch.object(infra, "PROMETHEUS_RULE_TARGET", str(rule_target)), \
         patch.object(infra, "MAPPINGS", [
           (src, sc, str(prod_scrape if tgt == "/etc/prometheus/scrape.d/pfc-production.yml"
                         else staging_scrape if tgt == "/etc/prometheus/scrape.d/pfc-staging.yml"
                         else rule_target if tgt == "/etc/prometheus/rules/57-pfc-web.yml" else tgt), m)
           for src, sc, tgt, m in infra.MAPPINGS
         ]):
      s_meta, s_data = bundle("d"*40, "split")
      s_entries = infra.parse_bundle(s_data, s_meta)
      live_calls = []
      def fail_on_second_live():
        live_calls.append(True)
        if len(live_calls) == 2:
          raise infra.engine.Refusal("live promtool failed after unlink")
      with self.assertRaisesRegex(infra.engine.Refusal, "live promtool failed"):
        infra.migrate_prometheus(self.prod_prom, self.staging_prom, s_meta, s_data, s_entries, False,
                                 validate=lambda *_: None, live=fail_on_second_live, write=local_write)
      self.assertTrue(legacy_scrape.exists())
      self.assertEqual(legacy_scrape.read_bytes(), c_entries[infra.PROMETHEUS_SCRAPE])
      self.assertFalse(prod_scrape.exists() or staging_scrape.exists())
      self.assertFalse((self.prod_prom / "pending.json").exists())
      self.assertFalse((self.staging_prom / "pending.json").exists())
      self.assertEqual(legacy_p.active(), c_meta["revision"])

  def test_nginx_migration_cli_selects_same_environments_without_absent_peer_lock(self):
    meta, data = self.split
    for case in ("absent", "empty", "db-only", "installed", "pending-staging", "pending-production"):
      with self.subTest(case=case), tempfile.TemporaryDirectory() as directory:
        base = Path(directory)
        systemd = base / "systemd"
        systemd.mkdir()
        prod = base / "production"
        (prod / "apps/web/releases").mkdir(parents=True)
        (prod / "db").mkdir()
        stage = base / "staging"
        if case != "absent":
          (stage / "infra/nginx/revisions").mkdir(parents=True)
        if case == "db-only":
          (stage / "db").mkdir()
        if case in ("installed", "pending-staging"):
          (stage / "apps/web/releases").mkdir(parents=True)
          local_write(systemd / "pfc-web-staging.service", (Path(__file__).resolve().parents[1] / "systemd/pfc-web-staging.service").read_bytes(), 0o644)
        if case == "pending-staging":
          (stage / "apps/web/.deploy-pending.json").write_text("{}")
        if case == "pending-production":
          (prod / "apps/web/.deploy-pending.json").write_text("{}")
        lock_path = base / "infra.lock"
        seen = []

        @contextlib.contextmanager
        def deploy_lock(deployment, allow_infra_pending=False):
          self.assertTrue(allow_infra_pending)
          self.assertTrue(deployment.releases.is_dir())
          seen.append(("web", deployment.environment))
          yield

        @contextlib.contextmanager
        def db_lock(db, allow_infra_pending=False):
          self.assertTrue(allow_infra_pending)
          seen.append(("db", db))
          yield

        @contextlib.contextmanager
        def delivery(_kind):
          yield meta, io.BytesIO(data)

        def migration(prod_root, staging_root, *_args):
          return {"stagingIncluded": staging_root is not None}

        # Actual global lock is isolated in temp storage; model root ownership
        # without requiring privileged test execution. External locks are mocked.
        real_fstat = os.fstat
        def root_fstat(fd):
          info = real_fstat(fd)
          return types.SimpleNamespace(st_mode=info.st_mode, st_uid=0, st_gid=0, st_nlink=info.st_nlink)

        args = ["pfc-infra", "migrate", "--scope=nginx", "--sha256=" + meta["sha256"]]
        with patch.object(infra, "PFC_ROOT", base), patch.object(infra, "SYSTEMD_DIR", systemd), \
             patch.object(infra, "INFRA_LOCK", lock_path), patch.object(infra, "verify_infra_host"), \
             patch.object(infra.commands, "delivery", delivery), patch.object(infra.commands, "lock", db_lock), \
             patch.object(infra.engine.Deployment, "lock", deploy_lock), \
             patch.object(infra.os, "fstat", side_effect=root_fstat), patch.object(infra.os, "umask"), \
             patch.object(infra, "migrate_nginx", side_effect=migration) as migrate, \
             contextlib.redirect_stdout(io.StringIO()):
          with patch.object(sys, "argv", args + ["--check"]):
            if case.startswith("pending"):
              with self.assertRaisesRegex(infra.engine.Refusal, "Interrupted application activation"):
                infra.main()
            else:
              self.assertEqual(infra.main(), 0)
          self.assertFalse(lock_path.exists())
          self.assertEqual(seen, [])
          with patch.object(sys, "argv", args):
            if case.startswith("pending"):
              with self.assertRaisesRegex(infra.engine.Refusal, "Interrupted application activation"):
                infra.main()
              migrate.assert_not_called()
              self.assertEqual(seen, [])
              continue
            self.assertEqual(infra.main(), 0)
          selected = stage / "infra/nginx" if case == "installed" else None
          self.assertEqual(migrate.call_count, 2)
          self.assertEqual([call.args[1] for call in migrate.call_args_list], [selected, selected])
          self.assertEqual([call.args[-1] for call in migrate.call_args_list], [True, False])
          expected = ([("web", "staging")] if case == "installed" else
                      [("db", "pfc_staging")] if case == "db-only" else [])
          self.assertEqual(seen, expected + [("db", "pfc_prod"), ("web", "production")])
          if case == "installed":
            pending = stage / "infra/nginx/pending.json"
            local_write(pending, infra.json_bytes({"previous": "c"*40, "target": "d"*40,
                                                  "migration": "nginx", "stagingIncluded": True}), 0o600)
            for scope in ("nginx-production", "nginx-staging"):
              seen.clear()
              with infra.operation_locks(scope, True, recovery=True) as included:
                self.assertTrue(included)
                self.assertEqual(seen, [("web", "staging"), ("db", "pfc_prod"), ("web", "production")])

  def test_surviving_peer_migration_checkpoint_status_recovery_and_negative_cases(self):
    for kind in ("nginx", "prometheus"):
      with self.subTest(kind=kind):
        prod_root, stage_root = (self.prod_nginx, self.staging_nginx) if kind == "nginx" else (self.prod_prom, self.staging_prom)
        prod_target = self.nginx_dir / "pfc-production.conf" if kind == "nginx" else self.scrape_dir / "pfc-production.yml"
        stage_target = self.nginx_dir / "pfc-staging.conf" if kind == "nginx" else self.scrape_dir / "pfc-staging.yml"
        legacy_scrape = self.scrape_dir / "pfc.yml"
        rule_target = self.rules_dir / "57-pfc-web.yml"
        c_meta, c_data = self.combined
        c_entries = infra.parse_bundle(c_data, c_meta)
        def dump():
          return "\n".join(f"# configuration file {p}:\n" + p.read_text()
                           for p in (prod_target, stage_target) if p.exists())
        def manager(root, scope):
          if kind == "nginx":
            return infra.NginxRevisions(root, scope=scope, validate=lambda *_: None, dump=dump, write=local_write)
          return infra.PrometheusRevisions(root, scope=scope, validate=lambda *_: None, live=lambda: None, write=local_write)
        replacements = ({
          "/etc/nginx/sites-enabled/pfc-production.conf": prod_target,
          "/etc/nginx/sites-enabled/pfc-staging.conf": stage_target,
        } if kind == "nginx" else {
          "/etc/prometheus/scrape.d/pfc-production.yml": prod_target,
          "/etc/prometheus/scrape.d/pfc-staging.yml": stage_target,
          "/etc/prometheus/rules/57-pfc-web.yml": rule_target,
        })
        with contextlib.ExitStack() as stack:
          for name, value in ({
            "NGINX_TARGET": prod_target, "NGINX_STAGING_TARGET": stage_target,
          } if kind == "nginx" else {
            "PROMETHEUS_SCRAPE_TARGET": legacy_scrape, "PROMETHEUS_PROD_SCRAPE_TARGET": prod_target,
            "PROMETHEUS_STAGING_SCRAPE_TARGET": stage_target, "PROMETHEUS_RULE_TARGET": rule_target,
          }).items():
            stack.enter_context(patch.object(infra, name, str(value)))
          stack.enter_context(patch.object(infra, "MAPPINGS",
            [(src, sc, str(replacements[tgt]) if tgt in replacements else tgt, mode)
             for src, sc, tgt, mode in infra.MAPPINGS]))
          legacy = manager(prod_root, kind)
          legacy.targets = ([(infra.NGINX_SOURCE, prod_target, 0o644)] if kind == "nginx" else
                            [(infra.PROMETHEUS_SCRAPE, legacy_scrape, 0o644), (infra.PROMETHEUS_RULE, rule_target, 0o644)])
          legacy.install(c_meta, c_data, c_entries, False)
          s_meta, s_data = bundle("d"*40, "split")
          s_entries = infra.parse_bundle(s_data, s_meta)
          kwargs = ({"validate": lambda *_: None, "dump": dump, "write": local_write} if kind == "nginx" else
                    {"validate": lambda *_: None, "live": lambda: None, "write": local_write})
          migrate = infra.migrate_nginx if kind == "nginx" else infra.migrate_prometheus
          recover_name = "recover_nginx_migration" if kind == "nginx" else "recover_prometheus_migration"
          prod = manager(prod_root, kind + "-production")
          stage = manager(stage_root, kind + "-staging")
          # Simulate process termination at the actual checkpoint removal,
          # leaving on-disk state exactly as a subsequent invocation sees it.
          for caller in (prod, stage):
            real_unlink = Path.unlink
            def interrupt(path, *args, **kwargs):
              if path == stage.pending:
                raise OSError("interrupted before peer marker removal")
              return real_unlink(path, *args, **kwargs)
            with patch.object(Path, "unlink", interrupt), \
                 patch.object(infra, recover_name, side_effect=OSError("process terminated")):
              with self.assertRaisesRegex(OSError, "process terminated"):
                migrate(prod_root, stage_root, s_meta, s_data, s_entries, False, **kwargs)
            self.assertFalse(prod.pending.exists())
            self.assertTrue(stage.pending.exists())
            self.assertEqual(prod.active(), s_meta["revision"])
            self.assertEqual(stage.active(), s_meta["revision"])
            record = infra.read_json(stage.pending)
            for mgr in (prod, stage):
              self.assertEqual(mgr.status()["pending"], record)
              with self.assertRaisesRegex(infra.engine.Refusal, "recover"):
                mgr.plan(s_meta, s_entries)
              with self.assertRaisesRegex(infra.engine.Refusal, "recover"):
                mgr.rollback(s_meta["revision"], True)
              with self.assertRaisesRegex(infra.engine.Refusal, "recover"):
                mgr.disable(True)

            local_write(prod.pending, infra.json_bytes({**record, "target": "e"*40}), 0o600)
            with self.assertRaisesRegex(infra.engine.Refusal, "Conflicting"):
              caller.recover()
            prod.pending.unlink()
            # Unknown on-disk drift must not delete or restore anything.
            original = stage_target.read_bytes()
            local_write(stage_target, b"unrelated", 0o644)
            with self.assertRaisesRegex(infra.engine.Refusal, "drift"):
              caller.recover()
            self.assertEqual(stage_target.read_bytes(), b"unrelated")
            self.assertEqual(prod.active(), s_meta["revision"])
            local_write(stage_target, original, 0o644)
            self.assertEqual(caller.recover()["status"], "recovered")
            self.assertEqual(prod.active(), c_meta["revision"])
            self.assertIsNone(stage.active())
            self.assertFalse(prod.pending.exists() or stage.pending.exists())
            self.assertFalse(stage_target.exists())

          # Interrupted after writing the first checkpoint, before the peer
          # checkpoint. Both archives were already saved, no live writes yet.
          def fail_peer_marker(path, data, mode):
            if path == stage.pending:
              raise OSError("interrupted before peer checkpoint")
            local_write(path, data, mode)
          with self.assertRaisesRegex(OSError, "interrupted before peer checkpoint"):
            migrate(prod_root, stage_root, s_meta, s_data, s_entries, False,
                    **{**kwargs, "write": fail_peer_marker})
          self.assertTrue(prod.pending.exists())
          self.assertFalse(stage.pending.exists())
          self.assertEqual(stage.status()["pending"], infra.read_json(prod.pending))
          self.assertEqual(stage.recover()["status"], "recovered")
          self.assertEqual(prod.active(), c_meta["revision"])
          self.assertFalse(prod.pending.exists() or stage.pending.exists())

          # A normal peer checkpoint is not a migration and cannot be
          # recovered through the other scope.
          local_write(stage.pending, infra.json_bytes({"previous": None, "target": s_meta["revision"]}), 0o600)
          self.assertIsNone(prod.status()["pending"])
          with self.assertRaisesRegex(infra.engine.Refusal, "No pending"):
            prod.recover()
          self.assertTrue(stage.pending.exists())
          stage.pending.unlink()


class LifecycleAnchorUpgradeTest(unittest.TestCase):
  """Execute the upgrade branch against isolated paths, not the host installer."""

  def test_lifecycle_upgrade_layouts_and_refusals(self):
    source_dir = Path(__file__).resolve().parent
    source = (source_dir / "infra-revision.py").read_bytes().replace(b"\r\n", b"\n")
    script = (source_dir / "install.sh").read_text()
    pinned = re.search(r"accepted_alloy=([0-9a-f]{64})", script)
    self.assertIsNotNone(pinned)
    self.assertEqual(infra.sha(source), pinned.group(1))
    self.assertIn("accepted_lifecycle_fixes=046abd6f0f7e33159bbfc9b68471282ee564934be3bc80b8f5c0cbd77f3f394c", script)
    old = b"# synthetic previously accepted anchor\n"
    for case in ("staging-only", "production-only", "dual", "pending", "alloy-pending", "unknown", "unsafe", "bad-source", "old-upgrade"):
      with self.subTest(case=case), tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        host = root / "host"
        for relative in ("usr/local/libexec/pfc", "usr/local/sbin", "run", "srv/pfc", "etc"):
          (host / relative).mkdir(parents=True)
        lib = host / "usr/local/libexec/pfc"
        anchor = lib / "infra-revision.py"
        local_write(anchor, b"unknown" if case == "unknown" else old, 0o755)
        (host / "usr/local/sbin/pfc-infra").symlink_to(anchor)
        envs = ("production",) if case == "production-only" else ("staging", "production") if case == "dual" else ("staging",)
        for env in envs:
          scope = host / "srv/pfc" / env / "infra/nginx"
          (scope / "revisions").mkdir(parents=True)
          local_write(scope / "current.json", b"fixture", 0o600)
        stage = host / "srv/pfc/staging/infra/nginx"
        if case == "pending":
          local_write(stage / "pending.json", b"fixture", 0o600)
        if case == "alloy-pending":
          scope = host / "srv/pfc/staging/infra/alloy"
          scope.mkdir()
          local_write(scope / "pending.json", b"fixture", 0o600)
        if case == "unsafe":
          stage.chmod(0o777)

        # The only substitutions are sandbox paths, synthetic old digest and
        # root/hostname/ownership emulation. Real shell, checksum, flock,
        # mode, symlink, nlink and atomic rename behavior are exercised.
        fixture = re.sub(r"/usr/local|/srv\b|/run\b|/etc\b|/usr(?=\s)", lambda match: str(host) + match.group(), script)
        fixture = re.sub(r"accepted_lifecycle_fixes=[0-9a-f]{64}", "accepted_lifecycle_fixes=" + infra.sha(old), fixture)
        fixture = fixture.replace("[[ $EUID = 0 ]]", "[[ 0 = 0 ]]").replace("$(hostname)", "shared")
        fixture = fixture.replace("install -o root -g root -m", "install -m")
        fixture = fixture.replace("umask 022\n", """umask 022
stat() {
  case "$2" in
    '%u') printf '0\\n' ;;
    '%a:%u:%g:%h') printf '%s:0:0:%s\\n' "$(command stat -c '%a' "$3")" "$(command stat -c '%h' "$3")" ;;
    *) command stat "$@" ;;
  esac
}
""", 1)
        payload = root / "payload" / "infra" / "operator"
        payload.mkdir(parents=True)
        (payload / "infra-revision.py").write_bytes(source + b"\n# changed" if case == "bad-source" else source)
        installer = payload / "install.sh"
        installer.write_text(fixture)
        before = {str(path.relative_to(host)): path.read_bytes()
                  for path in (host / "srv/pfc").rglob("*.json")}
        result = subprocess.run(["/bin/bash", str(installer), "--upgrade-lifecycle-fixes" if case == "old-upgrade" else "--upgrade-alloy"],
                                capture_output=True, text=True, timeout=15)
        if case in ("staging-only", "production-only", "dual"):
          self.assertEqual(result.returncode, 0, result.stderr)
          self.assertEqual(anchor.read_bytes(), source)
          repeated = subprocess.run(["/bin/bash", str(installer), "--upgrade-alloy"],
                                    capture_output=True, text=True, timeout=15)
          self.assertEqual(repeated.returncode, 0, repeated.stderr)
          self.assertEqual(anchor.read_bytes(), source)
        else:
          self.assertNotEqual(result.returncode, 0)
          self.assertEqual(anchor.read_bytes(), b"unknown" if case == "unknown" else old)
        self.assertEqual({path.name for path in (host / "srv/pfc").iterdir()}, set(envs))
        self.assertEqual({str(path.relative_to(host)): path.read_bytes()
                          for path in (host / "srv/pfc").rglob("*.json")}, before)
        for env in envs:
          self.assertFalse((host / "srv/pfc" / env / "infra/prometheus").exists())


class AlloySourceSecurityTest(unittest.TestCase):
  """Real path types, modes and links; emulate host identities and ACL probes."""
  def setUp(self):
    temp = tempfile.TemporaryDirectory()
    self.addCleanup(temp.cleanup)
    self.root = Path(temp.name)
    self.log_root = self.root / "var/log"
    self.directory = self.log_root / "nginx"
    self.directory.mkdir(parents=True)
    self.log_root.chmod(0o775)
    self.directory.chmod(0o755)
    self.access = self.directory / "pfc-staging.access.log"
    self.error = self.directory / "pfc-staging.error.log"
    for path in (self.access, self.error):
      local_write(path, b"synthetic only", 0o640)
    self.owners = {self.log_root: (0, 104), self.directory: (0, 4),
                   self.access: (33, 4), self.error: (33, 4)}
    self.acls = {
      self.log_root: "user::rwx\ngroup::rwx\nother::r-x",
      self.directory: ("user::rwx\ngroup::r-x\nother::r-x\n"
                       "default:user::rwx\ndefault:user:973:r--\ndefault:group::r-x\n"
                       "default:mask::r-x\ndefault:other::r-x"),
      self.access: "user::rw-\nuser:973:r--\ngroup::r-x\t#effective:r--\nmask::r--\nother::---",
      self.error: "user::rw-\nuser:973:r--\ngroup::r--\nmask::r--\nother::---",
    }
    self.users = {name: types.SimpleNamespace(pw_name=name, pw_uid=uid, pw_gid=gid)
                  for name, uid, gid in (("root",0,0),("syslog",103,104),("alloy",973,966),("www-data",33,33))}
    self.groups = {"syslog": types.SimpleNamespace(gr_gid=104, gr_mem=[]),
                   "adm": types.SimpleNamespace(gr_gid=4, gr_mem=[])}
    self.memberships = {"alloy": [966], "www-data": [33]}
    self.write_probe = {}
    self.read_failure = set()
    self.calls = []
    actual_lstat = Path.lstat
    def owned(path):
      info = actual_lstat(path)
      uid, gid = self.owners.get(path, (0, 0))
      return types.SimpleNamespace(st_mode=info.st_mode, st_nlink=info.st_nlink, st_dev=info.st_dev,
                                   st_ino=info.st_ino, st_uid=uid, st_gid=gid)
    # Keep the real protected_dir guard for project-internal ancestors; the
    # outer scratch /tmp is not part of the simulated host.
    real_guard = infra.engine.protected_dir
    def protected(path):
      self.calls.append(("protected", path))
      for part in (path, *path.parents):
        if part == self.root.parent:
          break
        info = part.lstat()
        infra.require(stat.S_ISDIR(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o022,
                      "Untrusted deployment directory")
    self.real_guard = real_guard
    def command(*args):
      if args[0] == "/usr/bin/getfacl":
        self.assertEqual(args[1:3], ("-cpn", "--"))
        return self.acls[Path(args[-1])]
      self.assertEqual(args[:-1], ("/usr/sbin/runuser","-u","alloy","--","/usr/bin/test","-r"))
      infra.require(Path(args[-1]) not in self.read_failure, "Cannot read source")
      return ""
    def run(args, **kwargs):
      self.assertEqual(args[:-1], ["/usr/sbin/runuser","-u","alloy","--","/usr/bin/test","-w"])
      return types.SimpleNamespace(returncode=self.write_probe.get(Path(args[-1]), 1))
    for mock in (patch.object(infra, "NGINX_LOG_DIRECTORY", self.directory),
                 patch.object(Path, "lstat", owned),
                 patch.object(infra.engine, "protected_dir", protected),
                 patch.object(infra.engine, "command", command),
                 patch.object(infra.subprocess, "run", run),
                 patch.object(infra.pwd, "getpwnam", side_effect=self.users.__getitem__),
                 patch.object(infra.pwd, "getpwall", side_effect=lambda: list(self.users.values())),
                 patch.object(infra.grp, "getgrnam", side_effect=self.groups.__getitem__),
                 patch.object(infra.os, "getgrouplist", side_effect=lambda user, gid: self.memberships[user])):
      mock.start()
      self.addCleanup(mock.stop)

  def validate(self):
    return infra.validate_nginx_log_sources("staging")

  def refuse(self, message):
    with self.assertRaisesRegex(infra.engine.Refusal, message):
      self.validate()

  def test_exact_shared_log_layout_and_root_protected_fallback(self):
    self.validate()
    self.assertIn(("protected", self.log_root.parent), self.calls)
    # No exception for generic infrastructure paths.
    with self.assertRaisesRegex(infra.engine.Refusal, "Untrusted deployment directory"):
      self.real_guard(self.log_root)
    self.log_root.chmod(0o755)
    self.owners[self.log_root] = (0,0)
    self.validate()

  def test_untrusted_writable_ancestor_or_log_root_refused(self):
    self.log_root.parent.chmod(0o775)
    self.refuse("Untrusted deployment directory")
    self.log_root.parent.chmod(0o755)
    self.owners[self.log_root] = (0,999)
    self.refuse("Untrusted system log writer")
    self.owners[self.log_root] = (0,104)
    self.log_root.chmod(0o777)
    self.refuse("Untrusted system log writer")

  def test_extra_write_principals_and_membership_refused(self):
    self.groups["syslog"].gr_mem.append("unexpected")
    self.refuse("Untrusted system log writer")
    self.groups["syslog"].gr_mem.clear()
    self.users["unexpected"] = types.SimpleNamespace(pw_name="unexpected", pw_uid=1001,pw_gid=104)
    self.refuse("Untrusted system log writer")
    del self.users["unexpected"]
    self.memberships["alloy"].append(104)
    self.refuse("Unexpected syslog group")
    self.memberships["alloy"].remove(104)
    self.memberships["www-data"].append(104)
    self.refuse("Unexpected syslog group")

  def test_unreviewed_acl_or_mask_refused(self):
    for path, value, message in (
      (self.log_root, self.acls[self.log_root] + "\nuser:1000:rwx\nmask::rwx", "Untrusted system log root ACL"),
      (self.directory, self.acls[self.directory].replace("default:user:973:r--", "default:user:973:rw-"), "Unsafe Nginx log directory ACL"),
      (self.access, self.acls[self.access].replace("user:973:r--", "user:973:rw-"), "Unsafe Alloy log source ACL"),
      (self.access, self.acls[self.access] + "\nuser:1000:r--", "Unsafe Alloy log source ACL"),
      (self.error, self.acls[self.error].replace("mask::r--", "mask::rw-"), "Unsafe Alloy log source ACL"),
    ):
      with self.subTest(path=path, message=message):
        old = self.acls[path]
        self.acls[path] = value
        self.refuse(message)
        self.acls[path] = old

  def test_wrong_source_metadata_and_directory_refused(self):
    self.directory.chmod(0o775)
    self.refuse("Unsafe dedicated Nginx")
    self.directory.chmod(0o755)
    self.owners[self.directory] = (0,999)
    self.refuse("Unsafe dedicated Nginx")
    self.owners[self.directory] = (0,4)
    for path in (self.access, self.error):
      self.owners[path] = (999,4)
      self.refuse("Unsafe Alloy log source metadata")
      self.owners[path] = (33,999)
      self.refuse("Unsafe Alloy log source metadata")
      self.owners[path] = (33,4)
      path.chmod(0o644)
      self.refuse("Unsafe Alloy log source metadata")
      path.chmod(0o640)

  def test_real_symlink_hardlink_fifo_refused(self):
    target = self.root / "outside"
    local_write(target, b"synthetic only", 0o640)
    self.access.unlink()
    self.access.symlink_to(target)
    self.refuse("Unsafe Alloy log source metadata")
    self.access.unlink()
    self.access.hardlink_to(target)
    self.refuse("Unsafe Alloy log source metadata")
    self.access.unlink()
    os.mkfifo(self.access, 0o640)
    self.refuse("Unsafe Alloy log source metadata")
    self.access.unlink()
    local_write(self.access, b"synthetic only", 0o640)
    # The directory symlink can target an otherwise identical real directory.
    self.directory.rename(self.log_root / "other")
    self.directory.symlink_to(self.log_root / "other")
    self.refuse("Unsafe dedicated Nginx")

  def test_system_log_root_symlink_refused(self):
    self.log_root.rename(self.root / "elsewhere")
    self.log_root.symlink_to(self.root / "elsewhere")
    self.refuse("Unsafe system log root")

  def test_alloy_read_write_probes_fail_closed(self):
    for path in (self.log_root, self.directory, self.access, self.error):
      for code in (0, 2):
        self.write_probe[path] = code
        self.refuse("Alloy log source is writable or permission probe failed")
        del self.write_probe[path]
    self.read_failure.add(self.error)
    self.refuse("Cannot read source")

  def test_replacement_during_validation_refused(self):
    probe = infra.alloy_source_nonwritable
    replacement = self.directory / "replacement"
    local_write(replacement, b"synthetic replacement", 0o640)
    def replacing(path):
      probe(path)
      if path == self.access:
        replacement.replace(path)
    with patch.object(infra, "alloy_source_nonwritable", side_effect=replacing):
      self.refuse("Alloy log source changed during validation")

  def test_selected_scope_and_web_pending_guard_retained(self):
    with self.assertRaisesRegex(infra.engine.Refusal, "Unexpected Alloy source environment"):
      infra.validate_nginx_log_sources("../other")
    base = self.root / "pfc"
    web = base / "staging/apps/web"
    web.mkdir(parents=True)
    (web / ".deploy-pending.json").symlink_to(self.root / "missing")
    with patch.object(infra, "has_web_evidence") as evidence:
      with self.assertRaisesRegex(infra.engine.Refusal, "Interrupted selected Web"):
        infra.validate_alloy_sources("staging", base)
      evidence.assert_not_called()
    (web / ".deploy-pending.json").unlink()
    with patch.object(infra, "has_web_evidence", return_value=True):
      infra.validate_alloy_sources("staging", base)


class AlloyLifecycleTest(unittest.TestCase):
  def setUp(self):
    temp = tempfile.TemporaryDirectory()
    self.addCleanup(temp.cleanup)
    self.root = Path(temp.name)
    self.base = self.root / "pfc"
    self.directory = self.root / "conf.d"
    self.directory.mkdir(mode=0o750)
    self.directory.chmod(0o750)
    self.gid = os.getgid()
    local_write(self.directory / "00-base.alloy", b'logging { level = "info" }\n', 0o640)
    local_write(self.directory / "toyswap-staging.alloy", b"synthetic peer", 0o640)
    self.read = infra.read_protected
    self.real_write = infra.write_atomic
    self.calls = []
    self.wrong_owner = set()
    self.wrong_group = set()
    self.bad_live = False

    # Exercise the real file guards and atomic writer with real modes/links.
    # Only root ownership is emulated in this unprivileged test process.
    actual_lstat = Path.lstat
    def owned(path):
      info = actual_lstat(path)
      return types.SimpleNamespace(st_mode=info.st_mode, st_nlink=info.st_nlink,
                                   st_size=info.st_size, st_uid=999 if path in self.wrong_owner else 0,
                                   st_gid=999 if path in self.wrong_group else self.gid if path.parent == self.directory or path == self.directory else 0)
    for mock in [patch.object(infra.engine, "protected_dir"),
                 patch.object(Path, "lstat", owned),
                 patch.object(infra.os, "fchown")]:
      mock.start()
      self.addCleanup(mock.stop)
    self.addCleanup(self.make_writable)

  def make_writable(self):
    for path in self.root.rglob("*"):
      if path.is_dir():
        path.chmod(0o700)

  def manager(self, env, installed=True):
    parent = self.base / env / "infra"
    if installed:
      parent.mkdir(parents=True, exist_ok=True)
    def validate(snapshot, gid):
      self.calls.append(("validate", sorted(snapshot)))
      infra.require(gid == self.gid and not any(b"invalid" in item for item in snapshot.values()), "Invalid candidate")
    def live(directory):
      self.calls.append(("live", directory))
      infra.require(not self.bad_live, "Invalid live Alloy configuration")
    def sources(selected, base):
      self.calls.append(("source", selected))
      infra.require((base / selected / "infra").is_dir(), "Selected Web not installed")
    def reload(directory):
      self.calls.append(("reload", directory))
    def write(path, data, mode, **kwargs):
      if path.parent == self.directory:
        self.assertEqual(kwargs, {"gid": self.gid, "staging_dir": self.directory.parent})
      self.real_write(path, data, mode, **kwargs)
    return infra.AlloyRevisions(parent / "alloy", "alloy-" + env, directory=self.directory,
                                gid=self.gid, validate=validate, live=live, sources=sources, reload=reload,
                                write=write)

  def install(self, mgr, revision="a", value="one", check=False, pre_alloy=False):
    meta, data = bundle(revision * 40, value, pre_alloy=pre_alloy)
    return mgr.install(meta, data, infra.parse_bundle(data, meta), check)

  def reloads(self):
    return sum(call[0] == "reload" for call in self.calls)

  def test_symmetric_first_install_upgrade_disable_rollback_and_absent_peer(self):
    for env in ("staging", "production"):
      with self.subTest(env=env):
        # Each case has an empty independent fixture state.
        mgr = self.manager(env)
        peer = "production" if env == "staging" else "staging"
        peer_bytes = (self.directory / "toyswap-staging.alloy").read_bytes()
        before_reload = self.reloads()
        self.assertFalse(mgr.status()["drift"])
        self.assertFalse(mgr.root.exists())
        self.assertEqual(self.install(mgr, check=True)["changed"], [str(mgr.target)])
        self.assertFalse(mgr.root.exists())
        self.assertFalse(mgr.target.exists())
        self.assertEqual(self.install(mgr)["status"], "prepared")
        self.assertIsNone(mgr.active())
        self.assertEqual(mgr.status()["onDiskRevision"], "a" * 40)
        self.assertEqual(mgr.status()["pending"]["phase"], "prepared")
        self.assertEqual(self.reloads(), before_reload)
        mgr.activate()
        self.assertEqual(mgr.active(), "a" * 40)
        self.assertFalse(mgr.pending.exists())
        self.assertFalse(mgr.status()["effectiveRevisionVerified"])
        self.assertEqual(self.install(mgr)["status"], "unchanged")
        self.install(mgr, "b", "two")
        mgr.activate()
        self.assertEqual(mgr.active(), "b" * 40)
        self.assertEqual(mgr.rollback("a" * 40, True)["status"], "planned")
        self.assertFalse(mgr.pending.exists())
        mgr.rollback("a" * 40, False)
        self.assertEqual(mgr.active(), "b" * 40)
        mgr.activate()
        self.assertEqual(mgr.active(), "a" * 40)
        self.assertTrue(mgr.disable(True)["alloyReloadRequired"])
        self.assertTrue(mgr.target.exists())
        mgr.disable(False)
        self.assertFalse(mgr.target.exists())
        self.assertEqual(mgr.active(), "a" * 40)
        mgr.activate()
        self.assertIsNone(mgr.active())
        self.assertFalse(mgr.pending.exists())
        self.assertEqual(mgr.disable(False)["status"], "unchanged")
        self.assertEqual(self.reloads() - before_reload, 4)
        self.assertEqual((self.directory / "toyswap-staging.alloy").read_bytes(), peer_bytes)
        self.assertFalse((self.base / peer).exists())
        self.assertEqual(mgr.rollback("a" * 40, False)["status"], "prepared")
        mgr.activate()
        mgr.disable(False)
        mgr.activate()
        # Remove only disposable test fixture directories before other case.
        import shutil
        self.make_writable()
        shutil.rmtree(self.base / env)
        self.directory.chmod(0o750)

  def test_source_refusal_blocks_preview_prepare_and_normal_activation(self):
    mgr = self.manager("staging")
    peer_bytes = (self.directory / "toyswap-staging.alloy").read_bytes()
    def refused(env, base):
      raise infra.engine.Refusal("Source contract changed")
    source = mgr.sources
    mgr.sources = refused
    for check in (True, False):
      with self.assertRaisesRegex(infra.engine.Refusal, "Source contract changed"):
        self.install(mgr, check=check)
      self.assertFalse(mgr.root.exists())
      self.assertFalse(mgr.target.exists())
      self.assertEqual(self.reloads(), 0)
    mgr.sources = source
    self.install(mgr)
    mgr.sources = refused
    before = mgr.pending.read_bytes()
    with self.assertRaisesRegex(infra.engine.Refusal, "Source contract changed"):
      mgr.activate()
    self.assertEqual(mgr.pending.read_bytes(), before)
    self.assertIsNone(mgr.active())
    self.assertEqual(self.reloads(), 0)
    self.assertEqual((self.directory / "toyswap-staging.alloy").read_bytes(), peer_bytes)

  def test_dual_environment_pending_gate_and_preserves_peer(self):
    stage, prod = self.manager("staging"), self.manager("production")
    self.install(stage)
    self.assertEqual(prod.status()["pending"], {"peerPending": True})
    with self.assertRaisesRegex(infra.engine.Refusal, "Pending"):
      self.install(prod)
    with self.assertRaisesRegex(infra.engine.Refusal, "peer"):
      prod.activate()
    stage.activate()
    self.install(prod)
    prod.activate()
    before = prod.target.read_bytes()
    stage.disable(False)
    stage.activate()
    self.assertEqual(prod.target.read_bytes(), before)
    self.assertEqual(prod.active(), "a" * 40)
    self.assertEqual(prod.status()["pending"], None)

  def test_rejects_partial_archive_legacy_and_drift_without_writes(self):
    mgr = self.manager("staging")
    with self.assertRaisesRegex(infra.engine.Refusal, "predates"):
      self.install(mgr, pre_alloy=True)
    meta, data = bundle("b" * 40, "one", omit_alloy=infra.ALLOY_MAPPINGS[1][0])
    with self.assertRaisesRegex(infra.engine.Refusal, "Missing"):
      infra.parse_bundle(data, meta)
    meta, data = bundle("b" * 40, "one")
    with self.assertRaisesRegex(infra.engine.Refusal, "checksum"):
      infra.parse_bundle(data + b"x", meta)
    with self.assertRaisesRegex(infra.engine.Refusal, "Invalid candidate"):
      self.install(mgr, value="invalid")
    self.assertFalse(mgr.root.exists())
    local_write(mgr.target, b"unmanaged", 0o640)
    with self.assertRaisesRegex(infra.engine.Refusal, "Unmanaged"):
      self.install(mgr)
    self.assertEqual(mgr.target.read_bytes(), b"unmanaged")
    self.assertFalse(mgr.root.exists())
    mgr.target.unlink()
    self.install(mgr)
    mgr.activate()
    before = mgr.target.read_bytes()
    local_write(mgr.target, b"manual drift", 0o640)
    self.assertTrue(mgr.status()["drift"])
    with self.assertRaisesRegex(infra.engine.Refusal, "drift"):
      mgr.disable(False)
    self.assertEqual(mgr.target.read_bytes(), b"manual drift")
    local_write(mgr.target, before, 0o640)
    self.assertFalse(mgr.status()["drift"])

  def test_peer_ownership_modes_and_unsafe_entries(self):
    mgr = self.manager("staging")
    peer = self.directory / "toyswap-staging.alloy"
    for invalid in ("symlink", "hardlink", "wrong-mode", "wrong-owner", "wrong-group", "directory", "extra"):
      with self.subTest(invalid=invalid):
        probe = self.directory / ("unknown.txt" if invalid == "extra" else "probe.alloy")
        if invalid == "symlink":
          probe.symlink_to(peer)
        elif invalid == "hardlink":
          os.link(peer, probe)
        elif invalid == "directory":
          probe.mkdir()
        else:
          local_write(probe, b"fixture", 0o644 if invalid == "wrong-mode" else 0o640)
          if invalid == "wrong-owner":
            self.wrong_owner.add(probe)
          if invalid == "wrong-group":
            self.wrong_group.add(probe)
        with self.assertRaises(infra.engine.Refusal):
          self.install(mgr)
        self.assertFalse(mgr.root.exists())
        self.assertFalse(mgr.target.exists())
        if invalid == "directory":
          probe.rmdir()
        else:
          probe.unlink()
        self.wrong_owner.discard(probe)
        self.wrong_group.discard(probe)

  def test_interrupted_publish_and_explicit_rollback_activation(self):
    mgr = self.manager("staging")
    write = mgr.write
    def interrupted(path, data, mode, **kwargs):
      write(path, data, mode, **kwargs)
      if path == mgr.target:
        raise KeyboardInterrupt("simulated process death after publication")
    mgr.write = interrupted
    with self.assertRaises(KeyboardInterrupt):
      self.install(mgr)
    mgr.write = write
    self.assertEqual(mgr.record()["phase"], "publishing")
    self.assertTrue(mgr.target.exists())
    self.assertEqual(mgr.status()["onDiskRevision"], "a" * 40)
    with self.assertRaisesRegex(infra.engine.Refusal, "recover"):
      mgr.activate()
    mgr.recover()
    self.assertFalse(mgr.target.exists())
    self.assertEqual(mgr.record()["phase"], "rollback-prepared")
    self.assertEqual(mgr.recover()["status"], "rollback-prepared")
    self.assertEqual(self.reloads(), 0)
    mgr.activate()
    self.assertFalse(mgr.pending.exists())
    self.assertIsNone(mgr.active())
    self.assertEqual(self.reloads(), 1)

  def test_activation_failure_restores_only_own_and_needs_approval(self):
    mgr = self.manager("production")
    self.install(mgr)
    mgr.activate()
    before = mgr.target.read_bytes()
    peer = self.directory / "toyswap-staging.alloy"
    peer_before = peer.read_bytes()
    self.install(mgr, "b", "two")
    reload = mgr.reload
    def failure(directory):
      reload(directory)
      raise infra.engine.Refusal("Reload failed")
    mgr.reload = failure
    with self.assertRaisesRegex(infra.engine.Refusal, "Reload failed"):
      mgr.activate()
    self.assertEqual(self.reloads(), 2)
    self.assertEqual(mgr.target.read_bytes(), before)
    self.assertEqual(mgr.active(), "a" * 40)
    self.assertEqual(mgr.record()["phase"], "rollback-prepared")
    self.assertEqual(peer.read_bytes(), peer_before)
    with self.assertRaisesRegex(infra.engine.Refusal, "Pending"):
      mgr.disable(False)
    mgr.reload = reload
    mgr.activate()
    self.assertEqual(self.reloads(), 3)
    self.assertFalse(mgr.pending.exists())
    self.assertEqual(mgr.active(), "a" * 40)

  def test_peer_drift_blocks_activation_and_recovery_without_overwrite(self):
    mgr = self.manager("production")
    self.install(mgr)
    owned = mgr.target.read_bytes()
    peer = self.directory / "toyswap-staging.alloy"
    previous = peer.read_bytes()
    local_write(peer, b"changed peer", 0o640)
    with self.assertRaisesRegex(infra.engine.Refusal, "drift"):
      mgr.activate()
    with self.assertRaisesRegex(infra.engine.Refusal, "drift"):
      mgr.recover()
    self.assertEqual(mgr.target.read_bytes(), owned)
    self.assertEqual(peer.read_bytes(), b"changed peer")
    self.assertEqual(self.reloads(), 0)
    local_write(peer, previous, 0o640)
    mgr.activate()
    self.assertEqual(self.reloads(), 1)

  def test_post_publish_validation_failure_restores_without_reloading(self):
    mgr = self.manager("staging")
    self.install(mgr)
    mgr.activate()
    before = mgr.target.read_bytes()
    live = mgr.live
    def invalid_live(directory):
      live(directory)
      if mgr.target.read_bytes() != before:
        raise infra.engine.Refusal("Actual combined validation failed")
    mgr.live = invalid_live
    with self.assertRaisesRegex(infra.engine.Refusal, "Actual combined"):
      self.install(mgr, "b", "two")
    self.assertEqual(mgr.target.read_bytes(), before)
    self.assertEqual(mgr.record()["phase"], "rollback-prepared")
    self.assertEqual(self.reloads(), 1)
    mgr.activate()
    self.assertEqual(self.reloads(), 2)
    self.assertIsNone(mgr.status()["pending"])

  def test_interruption_before_publish_and_absent_selected_preview(self):
    mgr = self.manager("staging", installed=False)
    with self.assertRaisesRegex(infra.engine.Refusal, "not installed"):
      self.install(mgr, check=True)
    self.assertFalse(mgr.root.exists())
    self.assertFalse((self.base / "staging").exists())
    mgr = self.manager("staging")
    write = mgr.write
    def interrupted(path, data, mode, **kwargs):
      write(path, data, mode, **kwargs)
      if path == mgr.pending:
        raise KeyboardInterrupt("after durable intent before fragment write")
    mgr.write = interrupted
    with self.assertRaises(KeyboardInterrupt):
      self.install(mgr)
    mgr.write = write
    self.assertFalse(mgr.target.exists())
    self.assertEqual(mgr.record()["phase"], "publishing")
    mgr.recover()
    mgr.activate()
    self.assertIsNone(mgr.active())
    self.assertEqual(self.reloads(), 1)

  def test_interruption_after_ack_before_pointer_and_invalid_pending(self):
    mgr = self.manager("staging")
    self.install(mgr)
    write = mgr.write
    def interrupted(path, data, mode, **kwargs):
      write(path, data, mode, **kwargs)
      if path == mgr.current:
        raise KeyboardInterrupt("after current pointer")
    mgr.write = interrupted
    with self.assertRaises(KeyboardInterrupt):
      mgr.activate()
    mgr.write = write
    self.assertEqual(mgr.active(), "a" * 40)
    self.assertEqual(mgr.record()["phase"], "activating")
    record = mgr.pending.read_bytes()
    local_write(mgr.pending, b'{"phase":"prepared"}', 0o600)
    with self.assertRaisesRegex(infra.engine.Refusal, "Invalid Alloy pending"):
      mgr.recover()
    local_write(mgr.pending, record, 0o600)
    mgr.recover()
    self.assertFalse(mgr.target.exists())
    self.assertEqual(self.reloads(), 1)
    mgr.activate()
    self.assertIsNone(mgr.active())
    self.assertEqual(self.reloads(), 2)


class AlloyNativeValidationTest(unittest.TestCase):
  def test_native_prospective_valid_invalid_and_duplicate(self):
    binary = os.environ.get("ALLOY_BIN")
    if not binary:
      self.skipTest("Use the verified ALLOY_BIN for native full-directory validation")
    self.assertIn("version v1.23.0 ", subprocess.check_output([binary, "--version"], text=True))
    root = Path(__file__).resolve().parents[1] / "alloy"
    snapshot = {"00-base.alloy": b'logging { level = "info" }\n'}
    for env in ("staging", "production"):
      name = f"pfc-web-{env}.alloy"
      snapshot[name] = (root / name).read_bytes()
    shared = os.environ.get("SHARED_ALLOY_FRAGMENT")
    if shared:
      snapshot["toyswap-staging.alloy"] = Path(shared).read_bytes()
    seen = []
    def validate(directory):
      seen.append({path.name: path.read_bytes() for path in directory.iterdir()})
      self.assertEqual(stat.S_IMODE(directory.stat().st_mode), 0o750)
      self.assertTrue(all(stat.S_IMODE(path.stat().st_mode) == 0o640 for path in directory.iterdir()))
      result = subprocess.run([binary, "validate", str(directory)], cwd="/", capture_output=True, timeout=30)
      infra.require(result.returncode == 0, "Native Alloy validation refused invalid snapshot")
    # Emulate root chown only. Run real pinned Alloy on the exact temporary
    # prospective directory; no collector service or source files are opened.
    with patch.object(infra.os, "chown"), patch.object(infra, "validate_alloy_directory", validate):
      infra.validate_alloy_prospective(snapshot, os.getgid())
      self.assertEqual(seen[-1], snapshot)
      with self.assertRaisesRegex(infra.engine.Refusal, "Native Alloy"):
        infra.validate_alloy_prospective({**snapshot, "invalid.alloy": b"} invalid !!!"}, os.getgid())
      with self.assertRaisesRegex(infra.engine.Refusal, "Native Alloy"):
        infra.validate_alloy_prospective({**snapshot, "duplicate.alloy": snapshot["pfc-web-staging.alloy"]}, os.getgid())

  def test_root_and_collector_validation_commands_are_distinct(self):
    info = types.SimpleNamespace(st_mode=stat.S_IFREG | 0o755, st_uid=0)
    with patch.object(infra.engine, "protected_dir"), patch.object(Path, "lstat", return_value=info), \
         patch.object(infra.engine, "command", return_value="alloy, version v1.23.0 (branch: HEAD)"), \
         patch.object(infra.subprocess, "run", return_value=types.SimpleNamespace(returncode=0)) as run:
      infra.validate_alloy_directory(Path("/approved/fixture"))
      self.assertEqual(run.call_args_list[0].args[0], [infra.ALLOY, "validate", "/approved/fixture"])
      self.assertEqual(run.call_args_list[1].args[0], ["/usr/sbin/runuser", "-u", "alloy", "--", infra.ALLOY, "validate", "/approved/fixture"])
      self.assertTrue(all(call.kwargs["cwd"] == "/" for call in run.call_args_list))


class AlloyCliTest(unittest.TestCase):
  def test_shared_lock_path_matches_approved_contract(self):
    self.assertEqual(infra.ALLOY_LOCK, Path("/run/shared-alloy-config.lock"))

  def test_explicit_host_and_nonmutating_preview_lock_selection(self):
    with patch.object(infra.socket, "gethostname", return_value="not-shared"), \
         patch.object(infra.engine, "verify_platform") as verify:
      with self.assertRaisesRegex(infra.engine.Refusal, "host"):
        infra.verify_infra_host("alloy-staging", "install")
      verify.assert_not_called()
    for scope_args in (["--scope=alloy-staging"], ["--scope=alloy", "--environment=production"]):
      for action, args in (("status", []), ("disable", ["--check"])):
        with patch.object(sys, "argv", ["pfc-infra", action, *scope_args, *args]), \
             patch.object(infra, "verify_infra_host"), \
             patch.object(infra, "status_locks", return_value=contextlib.nullcontext()) as read_lock, \
             patch.object(infra, "operation_locks") as mutating_lock, \
             patch.object(infra, "AlloyRevisions") as manager, \
             contextlib.redirect_stdout(io.StringIO()):
          manager.return_value.status.return_value = {"drift": False, "pending": None}
          manager.return_value.disable.return_value = {"status": "planned"}
          self.assertEqual(infra.main(), 0)
          read_lock.assert_called_once()
          mutating_lock.assert_not_called()

  def test_shared_locks_are_nonmutating_on_preview_and_exclusive_on_apply(self):
    with tempfile.TemporaryDirectory() as temp:
      root = Path(temp)
      infra_lock, alloy_lock = root / "infra.lock", root / "alloy.lock"
      real_fstat = os.fstat
      def root_fstat(fd):
        actual = real_fstat(fd)
        return types.SimpleNamespace(st_mode=actual.st_mode, st_uid=0, st_gid=0, st_nlink=actual.st_nlink)
      with patch.object(infra, "INFRA_LOCK", infra_lock), patch.object(infra, "ALLOY_LOCK", alloy_lock), \
           patch.object(infra.engine, "protected_dir"), patch.object(infra.os, "fstat", root_fstat), \
           patch.object(infra.commands, "lock") as db, patch.object(infra.engine, "Deployment") as web:
        with infra.status_locks("alloy-staging"):
          self.assertFalse(infra_lock.exists() or alloy_lock.exists())
        with infra.operation_locks("alloy-production", True):
          self.assertTrue(infra_lock.exists() and alloy_lock.exists())
          with self.assertRaises(BlockingIOError):
            with infra.status_locks("alloy-staging"):
              self.fail("Preview bypassed active writer")
          with self.assertRaises(BlockingIOError):
            with infra.operation_locks("alloy-staging", True):
              self.fail("Peer bypassed active writer")
        with infra.status_locks("alloy-staging"):
          self.assertTrue(infra_lock.exists() and alloy_lock.exists())
        db.assert_not_called()
        web.assert_not_called()

  def test_reload_is_one_private_post_and_checks_pid(self):
    with patch.object(infra, "alloy_service_identity", side_effect=["100", "100"]) as identity, \
         patch.object(infra, "alloy_request") as request:
      infra.reload_alloy(infra.ALLOY_DIR)
      self.assertEqual(identity.call_count, 2)
      request.assert_called_once_with("POST", "/-/reload")
    with patch.object(infra, "alloy_service_identity", side_effect=["100", "101"]), \
         patch.object(infra, "alloy_request"):
      with self.assertRaisesRegex(infra.engine.Refusal, "process changed"):
        infra.reload_alloy(infra.ALLOY_DIR)



if __name__ == "__main__":
  unittest.main()
