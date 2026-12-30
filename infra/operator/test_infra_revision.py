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


def bundle(revision, value, extra=None, tamper=False, legacy=False, apex=False, pre_backup=False, pre_prometheus=False, pre_monitor=False, combined=False):
  release = "2026-12-08T00-00-00-000Z_" + revision[:12]
  mappings = (infra.LEGACY_MAPPINGS if legacy else
              infra.NGINX_MAPPINGS if pre_backup else
              infra.BACKUP_MAPPINGS if pre_prometheus else
              infra.PROMETHEUS_MAPPINGS if pre_monitor else
              infra.COMBINED_MONITOR_MAPPINGS if combined else
              infra.MAPPINGS)
  files = {name: (name + value).encode() for name, _, _, _ in mappings}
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
      infra.verify_infra_host("production", "uninstall")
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
    self.addCleanup(self.make_writable)
    self.prod_nginx = self.root / "prod/infra/nginx"
    self.staging_nginx = self.root / "staging/infra/nginx"
    self.prod_prom = self.root / "prod/infra/prometheus"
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
      res = infra.migrate_nginx(self.prod_nginx, absent_staging_nginx, s_meta, s_data, s_entries, False,
                                validate=lambda *_: None, dump=dump, write=local_write)
      self.assertFalse(res["stagingIncluded"])
      self.assertTrue(prod_target.exists())
      self.assertFalse(staging_target.exists())
      self.assertFalse(absent_staging_nginx.exists())


class WebUninstallTest(unittest.TestCase):
  make_writable = InfraRevisionTest.make_writable

  def setUp(self):
    temp = tempfile.TemporaryDirectory()
    self.addCleanup(temp.cleanup)
    self.root = Path(temp.name)
    for mock in [patch.object(infra.engine, "protected_dir"), patch.object(infra, "read_protected", local_read),
                 patch.object(infra, "write_atomic", local_write), patch.object(infra.engine, "sync_directory")]:
      mock.start()
      self.addCleanup(mock.stop)
    self.addCleanup(self.make_writable)
    self.base = self.root / "srv/pfc"
    self.lib = self.root / "libexec/pfc"
    self.systemd_dir = self.root / "systemd"
    self.nginx_dir = self.root / "nginx"
    self.prom_dir = self.root / "prometheus"
    for d in (self.base, self.lib, self.systemd_dir, self.nginx_dir,
              self.prom_dir / "scrape.d", self.prom_dir / "rules"):
      d.mkdir(parents=True)

    self.split = bundle("e"*40, "split")
    self.host = "shared"
    self.unit_states = {
      "pfc-web-staging.service": {
        "LoadState": "loaded", "ActiveState": "inactive", "UnitFileState": "disabled",
        "User": "pfc-web-staging", "Group": "pfc-web-staging",
        "WorkingDirectory": str(self.base / "staging/apps/web/current"),
        "FragmentPath": str(self.systemd_dir / "pfc-web-staging.service"),
        "NeedDaemonReload": "no", "DropInPaths": "",
      },
      "pfc-web-production.service": {
        "LoadState": "loaded", "ActiveState": "active", "UnitFileState": "enabled",
        "User": "pfc-web-production", "Group": "pfc-web-production",
        "WorkingDirectory": str(self.base / "production/apps/web/current"),
        "FragmentPath": str(self.systemd_dir / "pfc-web-production.service"),
        "NeedDaemonReload": "no", "DropInPaths": "",
      },
    }
    self.systemctl_calls = []

    def fake_systemctl(*args):
      self.systemctl_calls.append(args)
      if args[0] == "show":
        unit = args[1]
        st = self.unit_states[unit]
        return types.SimpleNamespace(returncode=0, stdout="\n".join(f"{k}={v}" for k, v in st.items()) + "\n")
      if args[0] == "stop":
        self.unit_states[args[1]]["ActiveState"] = "inactive"
        return types.SimpleNamespace(returncode=0, stdout="")
      if args[0] == "disable":
        self.unit_states[args[1]]["UnitFileState"] = "disabled"
        return types.SimpleNamespace(returncode=0, stdout="")
      if args[0] == "daemon-reload":
        for unit, st in self.unit_states.items():
          if not (self.systemd_dir / unit).exists():
            st["LoadState"] = "not-found"
        return types.SimpleNamespace(returncode=0, stdout="")
      return types.SimpleNamespace(returncode=1, stdout="")

    self.fake_systemctl = fake_systemctl
    self._setup_env("staging")
    self._setup_env("production")

  def _setup_env(self, env):
    meta, data = self.split
    entries = infra.parse_bundle(data, meta)
    env_root = self.base / env
    for sub in ("infra/revisions", "infra/nginx/revisions", "infra/prometheus/revisions",
                "apps/web/releases/rel1", "shared/config", "shared/data/web", "db/backups"):
      (env_root / sub).mkdir(parents=True, exist_ok=True)
    (self.lib / env).mkdir(parents=True, exist_ok=True)
    (env_root / "apps/web/current").symlink_to("releases/rel1")
    local_write(env_root / "shared/config/web.env", b"PORT=7100\nDATABASE_URL=secret\n", 0o600)
    local_write(env_root / "shared/data/web/keep.txt", b"canonical-data", 0o644)
    local_write(env_root / "db/backups/keep.dump", b"backup-data", 0o600)
    unit_src = f"infra/systemd/pfc-web-{env}.service"
    local_write(self.systemd_dir / f"pfc-web-{env}.service", entries[unit_src], 0o644)
    local_write(self.lib / env / "web-preflight.mjs", entries["infra/systemd/web-preflight.mjs"], 0o644)
    rev_mgr = infra.Revisions(env, env_root / "infra", validate=lambda *_: None, system=lambda: None, write=local_write)
    rev_mgr.save(meta, data)
    local_write(env_root / "infra/current.json", infra.json_bytes({"revision": meta["revision"]}), 0o600)

    n_mgr = infra.NginxRevisions(env_root / "infra/nginx", scope=f"nginx-{env}", validate=lambda *_: None, dump=self._dump, write=local_write)
    n_mgr.save(meta, data)
    local_write(self.nginx_dir / f"pfc-{env}.conf", entries[infra.NGINX_SCOPE_SOURCES[f"nginx-{env}"]], 0o644)
    local_write(env_root / "infra/nginx/current.json", infra.json_bytes({"revision": meta["revision"]}), 0o600)

    p_mgr = infra.PrometheusRevisions(env_root / "infra/prometheus", validate=lambda *_: None, live=lambda: None, write=local_write, scope=f"prometheus-{env}")
    p_mgr.save(meta, data)
    scrape_src = infra.PROMETHEUS_PROD_SCRAPE if env == "production" else infra.PROMETHEUS_STAGING_SCRAPE
    local_write(self.prom_dir / "scrape.d" / f"pfc-{env}.yml", entries[scrape_src], 0o644)
    if env == "production":
      local_write(self.prom_dir / "rules/57-pfc-web.yml", entries[infra.PROMETHEUS_RULE], 0o644)
    local_write(env_root / "infra/prometheus/current.json", infra.json_bytes({"revision": meta["revision"]}), 0o600)

  def _dump(self):
    parts = []
    for p in sorted(self.nginx_dir.glob("*.conf")):
      parts.append(f"# configuration file {p}:\n" + p.read_text())
    return "\n".join(parts)

  def _uninstaller(self, env, host=None):
    return infra.WebUninstall(
      env, "web", host=host or self.host, base=self.base, lib=self.lib, systemd_dir=self.systemd_dir,
      nginx_dir=self.nginx_dir, prometheus_dir=self.prom_dir, systemctl=self.fake_systemctl,
      nginx_validate=lambda *_: None, nginx_dump_fn=self._dump,
      prom_validate=lambda *_: None, prom_live=lambda: None, write=local_write,
    )

  def test_preview_is_nonmutating_and_detaches_only_selected_env_preserving_peer_and_data(self):
    staging_u = self._uninstaller("staging")
    plan = staging_u.preview()
    self.assertFalse(plan["alreadyUninstalled"])
    self.assertTrue(plan["destructiveCleanupDeferred"])
    self.assertEqual(plan["archiveGateRequired"], "#109")
    self.assertEqual(plan["host"], "shared")
    self.assertIn(str(self.nginx_dir / "pfc-staging.conf"), plan["ownedPaths"])
    self.assertIn(str(self.prom_dir / "scrape.d/pfc-staging.yml"), plan["ownedPaths"])
    self.assertEqual(plan["retainedDependencies"]["database"], "pfc_staging")
    self.assertEqual(plan["retainedDependencies"]["serviceAccount"], "pfc-web-staging")
    self.assertTrue(plan["retainedDependencies"]["peerEnvironment"]["present"])
    self.assertEqual(self.systemctl_calls, [("show", "pfc-web-staging.service", "-p",
                                             "LoadState,ActiveState,UnitFileState,User,Group,WorkingDirectory,FragmentPath,NeedDaemonReload,DropInPaths")])
    # No files or locks created during preview.
    self.assertTrue((self.nginx_dir / "pfc-staging.conf").exists())
    self.assertFalse((self.base / "staging/infra/uninstall-pending.json").exists())

    # F01: changing web.env bytes or current symlink target invalidates planDigest.
    local_write(self.base / "staging/shared/config/web.env", b"PORT=7101\n", 0o600)
    with patch.object(infra.commands, "approve"):
      with self.assertRaisesRegex(infra.engine.Refusal, "drift"):
        staging_u.apply(plan["planDigest"])

    plan2 = staging_u.preview()
    (self.base / "staging/apps/web/releases/rel2").mkdir()
    (self.base / "staging/apps/web/current").unlink()
    (self.base / "staging/apps/web/current").symlink_to("releases/rel2")
    with patch.object(infra.commands, "approve"):
      with self.assertRaisesRegex(infra.engine.Refusal, "drift"):
        staging_u.apply(plan2["planDigest"])

    # Re-preview and apply staging detachment.
    plan3 = staging_u.preview()
    with patch.object(infra.commands, "approve") as approve_mock:
      res = staging_u.apply(plan3["planDigest"])
    approve_mock.assert_called_once()
    self.assertEqual(res["status"], "detached")
    self.assertFalse((self.nginx_dir / "pfc-staging.conf").exists())
    self.assertFalse((self.prom_dir / "scrape.d/pfc-staging.yml").exists())
    self.assertFalse((self.systemd_dir / "pfc-web-staging.service").exists())
    # F01: web.env, current symlink, releases, data, db, revisions, and production peer remain intact.
    self.assertTrue((self.base / "staging/apps/web/current").is_symlink())
    self.assertTrue((self.base / "staging/shared/config/web.env").exists())
    self.assertTrue((self.base / "staging/shared/data/web/keep.txt").exists())
    self.assertTrue((self.base / "staging/db/backups/keep.dump").exists())
    self.assertTrue((self.base / "staging/infra/revisions").exists())
    self.assertTrue((self.nginx_dir / "pfc-production.conf").exists())
    self.assertTrue((self.prom_dir / "scrape.d/pfc-production.yml").exists())
    self.assertTrue((self.prom_dir / "rules/57-pfc-web.yml").exists())
    self.assertEqual(self.unit_states["pfc-web-production.service"]["ActiveState"], "active")

    # Idempotent re-run when already detached.
    plan4 = staging_u.preview()
    self.assertTrue(plan4["alreadyUninstalled"])
    self.assertEqual(staging_u.apply(plan4["planDigest"])["status"], "already-uninstalled")

  def test_refuses_unmanaged_ownership_wrong_host_contract_drift_and_blocks_writers(self):
    # F02: unmanaged unit without active infra revision is refused.
    (self.base / "staging/infra/current.json").unlink()
    with self.assertRaisesRegex(infra.engine.Refusal, "unknown file ownership"):
      self._uninstaller("staging").preview()
    meta, _ = self.split
    local_write(self.base / "staging/infra/current.json", infra.json_bytes({"revision": meta["revision"]}), 0o600)

    # F02: invalid unit User/WorkingDirectory contract is refused.
    self.unit_states["pfc-web-staging.service"]["User"] = "root"
    with self.assertRaisesRegex(infra.engine.Refusal, "service contract"):
      self._uninstaller("staging").preview()
    self.unit_states["pfc-web-staging.service"]["User"] = "pfc-web-staging"

    # F02: invalid/drifted uninstall-pending.json is refused on resume.
    local_write(self.base / "staging/infra/uninstall-pending.json", infra.json_bytes({
      "app": "web", "environment": "staging", "host": "wrong-host",
      "planDigest": "a" * 64, "activeInfraRevision": meta["revision"], "expectedFiles": {},
    }), 0o600)
    with self.assertRaisesRegex(infra.engine.Refusal, "Invalid uninstall pending"):
      self._uninstaller("staging").preview()

    # F03: uninstall-pending.json blocks Revisions.plan.
    rev_mgr = infra.Revisions("staging", self.base / "staging/infra", validate=lambda *_: None, system=lambda: None, write=local_write)
    with self.assertRaisesRegex(infra.engine.Refusal, "uninstall"):
      rev_mgr.plan(meta, infra.parse_bundle(self.split[1], meta))
    (self.base / "staging/infra/uninstall-pending.json").unlink()

    # F03: wrong host refused by verify_infra_host.
    with patch.object(infra.socket, "gethostname", return_value="other-host"), \
         patch.object(infra.engine, "verify_platform", side_effect=infra.engine.Refusal("Target hostname mismatch")):
      with self.assertRaisesRegex(infra.engine.Refusal, "hostname mismatch"):
        infra.verify_infra_host("staging", "uninstall", expected_host="shared")

    # Unsafe symlink and unmanaged nginx vhost refused.
    (self.base / "staging/apps/web/current").unlink()
    (self.base / "staging/apps/web/current").symlink_to("/etc/passwd")
    with self.assertRaisesRegex(infra.engine.Refusal, "Unsafe release symlink"):
      self._uninstaller("staging").preview()
    (self.base / "staging/apps/web/current").unlink()
    (self.base / "staging/apps/web/current").symlink_to("releases/rel1")
    local_write(self.nginx_dir / "pfc-staging.conf", b"unmanaged", 0o644)
    with self.assertRaisesRegex(infra.engine.Refusal, "drift"):
      self._uninstaller("staging").preview()


if __name__ == "__main__":
  unittest.main()
