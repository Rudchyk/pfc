"""DB-free collector behavior with synthetic systemd snapshots."""
import contextlib
import datetime
import json
import os
import stat
from pathlib import Path
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import patch

import collect

NOW = 1796952000


def stamp(value):
  return datetime.datetime.fromtimestamp(value, datetime.timezone.utc).strftime("%a %Y-%m-%d %H:%M:%S UTC")


def service(**overrides):
  return {"LoadState": "loaded", "ActiveState": "inactive", "Result": "success",
          "ExecMainCode": "1", "ExecMainStatus": "0",
          "ExecMainStartTimestamp": stamp(NOW - 100),
          "ExecMainExitTimestamp": stamp(NOW - 97), **overrides}


STATUS = {"lastRunTimestamp": NOW - 100, "lastRunSuccess": True, "lastSuccessTimestamp": NOW - 97}
TIMER = {"LoadState": "loaded", "ActiveState": "active", "LastTriggerUSec": stamp(NOW - 101)}


@contextlib.contextmanager
def local_output_directory(path):
  fd = os.open(path.parent, os.O_DIRECTORY | os.O_NOFOLLOW)
  try:
    yield fd, lambda: None
  finally:
    os.close(fd)


class CollectorTest(unittest.TestCase):
  def metrics(self, status=STATUS, before=None, after=None, timer=TIMER):
    return collect.classify(status, before if before is not None else service(),
                            after if after is not None else service(), timer, NOW)

  def test_success_and_fresh_trigger(self):
    metrics = self.metrics()
    self.assertEqual(metrics["last_run_success"], 1)
    self.assertEqual(metrics["last_run_known"], 1)
    self.assertEqual(metrics["last_success_known"], 1)
    self.assertEqual(metrics["last_trigger_timestamp_seconds"], NOW - 101)

  def test_running_false_is_not_failure(self):
    running = service(ActiveState="activating", ExecMainExitTimestamp="")
    status = dict(STATUS, lastRunSuccess=False, lastSuccessTimestamp=NOW - 86400)
    metrics = self.metrics(status, running, running)
    self.assertEqual(metrics["running"], 1)
    self.assertNotIn("last_run_success", metrics)
    self.assertEqual(metrics["last_success_timestamp_seconds"], NOW - 86400)

  def test_initial_running_backup_has_no_recorded_success(self):
    running = service(ActiveState="activating", ExecMainExitTimestamp="")
    metrics = self.metrics(dict(STATUS, lastRunSuccess=False, lastSuccessTimestamp=None), running, running)
    self.assertEqual(metrics["last_success_known"], 0)
    self.assertEqual(metrics["running"], 1)
    self.assertNotIn("last_success_timestamp_seconds", metrics)
    self.assertNotIn("last_run_success", metrics)
    self.assertEqual(self.metrics(None)["last_success_known"], 0)

  def test_signal_exit_is_failure_even_if_reported_result_success(self):
    killed = service(ExecMainCode="2", ExecMainStatus="9")
    metrics = self.metrics(STATUS, killed, killed)
    self.assertEqual(metrics["last_run_known"], 1)
    self.assertEqual(metrics["last_run_success"], 0)

  def test_prelock_failure_does_not_reuse_old_success(self):
    failed = service(ActiveState="failed", Result="exit-code", ExecMainStatus="1")
    metrics = self.metrics(STATUS, failed, failed)
    self.assertEqual(metrics["last_run_success"], 0)
    self.assertEqual(metrics["last_success_timestamp_seconds"], NOW - 97)

  def test_preexec_failure_without_start(self):
    failed = service(ActiveState="failed", Result="resources", ExecMainStartTimestamp="", ExecMainExitTimestamp="")
    self.assertEqual(self.metrics(None, failed, failed)["last_run_success"], 0)

  def test_reboot_and_races_are_unknown(self):
    reset = service(ExecMainStartTimestamp="", ExecMainExitTimestamp="", ExecMainCode="0")
    for metrics in (self.metrics(STATUS, reset, reset), self.metrics(STATUS, reset, service())):
      self.assertEqual(metrics["last_run_known"], 0)
      self.assertNotIn("last_run_success", metrics)
      self.assertEqual(metrics["last_success_timestamp_seconds"], NOW - 97)

  def test_mismatched_json_cannot_prove_success(self):
    metrics = self.metrics(dict(STATUS, lastRunTimestamp=NOW - 86400, lastSuccessTimestamp=NOW - 86397))
    self.assertNotIn("last_run_success", metrics)

  def test_timer_disabled_and_bad_timestamp(self):
    for timer in (dict(TIMER, ActiveState="inactive"), dict(TIMER, LastTriggerUSec="oops"), None):
      self.assertEqual(self.metrics(timer=timer)["timer_state_valid"], 0)

  def test_ancestor_contract_refuses_unsafe_ownership_mode_and_symlink(self):
    for mode, owner in ((stat.S_IFDIR | 0o755, 12345), (stat.S_IFDIR | 0o775, 0), (stat.S_IFLNK | 0o777, 0)):
      with patch.object(Path, "lstat", return_value=SimpleNamespace(st_mode=mode, st_uid=owner)):
        with self.assertRaises(ValueError):
          collect.trusted_directory(Path("/srv/pfc/production/db"))
    with patch.object(Path, "lstat", return_value=SimpleNamespace(st_mode=stat.S_IFDIR | 0o755, st_uid=0)):
      collect.trusted_directory(Path("/srv/pfc/production/db"))

  def test_untrusted_status_and_duplicates(self):
    with tempfile.TemporaryDirectory() as directory:
      file = Path(directory) / "status.json"
      file.write_text(json.dumps(STATUS))
      file.chmod(0o600)
      with patch.object(collect, "trusted_directory"), patch.object(collect.os, "fstat") as fake:
        fake.return_value = SimpleNamespace(st_uid=0, st_gid=0, st_mode=stat.S_IFREG | 0o600,
                                            st_nlink=1, st_size=100)
        self.assertEqual(collect.read_status(file, NOW), STATUS)
        for raw in ('{"lastRunTimestamp":1,"lastRunTimestamp":2}', json.dumps(dict(STATUS, lastRunSuccess=1)),
                    json.dumps(dict(STATUS, lastRunTimestamp=NOW + 1)),
                    json.dumps(dict(STATUS, lastSuccessTimestamp=NOW - 101)),
                    json.dumps(dict(STATUS, lastRunSuccess=False)),
                    json.dumps(dict(STATUS, lastSuccessTimestamp=None)), "x" * 4097):
          file.write_text(raw)
          with self.assertRaises(ValueError):
            collect.read_status(file, NOW)
      symlink = Path(directory) / "link"
      symlink.symlink_to(file)
      with patch.object(collect, "trusted_directory"), self.assertRaises(OSError):
        collect.read_status(symlink, NOW)

  def test_offsite_source_age_and_separate_prefix(self):
    status = dict(STATUS, sourceTimestamp=NOW - 900)
    metrics = self.metrics(status)
    self.assertEqual(metrics["last_source_timestamp_seconds"], NOW - 900)
    self.assertNotIn("last_source_timestamp_seconds", self.metrics())
    with tempfile.TemporaryDirectory() as directory:
      output = Path(directory) / "pfc_offsite_backup.prom"
      with patch.object(collect, "output_directory", local_output_directory):
        collect.publish(output, metrics, "pfc_offsite_backup")
      self.assertIn("pfc_offsite_backup_last_source_timestamp_seconds", output.read_text())
      self.assertNotIn("pfc_backup_", output.read_text())

  def test_atomic_output_has_only_fixed_metrics(self):
    with tempfile.TemporaryDirectory() as directory:
      output = Path(directory) / "pfc_backup.prom"
      with patch.object(collect, "output_directory", local_output_directory):
        collect.publish(output, self.metrics())
      self.assertEqual(output.stat().st_mode & 0o777, 0o644)
      self.assertIn("# HELP pfc_backup_last_run_success ", output.read_text())
      self.assertIn('pfc_backup_last_run_success{backup="postgres",environment="production"} 1', output.read_text())
      self.assertEqual(list(Path(directory).iterdir()), [output])


class DirectoryContractTest(unittest.TestCase):
  def setUp(self):
    self.temp = tempfile.TemporaryDirectory()
    self.addCleanup(self.temp.cleanup)
    self.base = Path(self.temp.name)
    self.parent = self.base / "prometheus"
    self.parent.mkdir(mode=0o755)
    self.leaf = self.parent / "node-exporter"
    self.leaf.mkdir(mode=0o755)
    self.output = self.leaf / "pfc_backup.prom"
    self.parent_owner = 12345
    original_fstat = os.fstat

    def fstat(fd):
      info = original_fstat(fd)
      path = Path(os.readlink(f"/proc/self/fd/{fd}"))
      owner = self.parent_owner if path == self.parent else 0
      return SimpleNamespace(st_uid=owner, st_gid=owner, st_mode=info.st_mode,
                             st_dev=info.st_dev, st_ino=info.st_ino)

    for mock in (patch.object(collect, "trusted_directory"),
                 patch.object(collect.pwd, "getpwnam", return_value=SimpleNamespace(pw_uid=12345, pw_gid=12345)),
                 patch.object(collect.os, "fstat", side_effect=fstat)):
      mock.start()
      self.addCleanup(mock.stop)

  def test_prometheus_owned_parent_and_root_textfile_directory(self):
    collect.publish(self.output, {"collection_timestamp_seconds": NOW})
    self.assertTrue(self.output.exists())

  def test_root_parent_does_not_require_prometheus_account(self):
    self.parent_owner = 0
    with patch.object(collect.pwd, "getpwnam", side_effect=KeyError("prometheus")) as lookup:
      collect.publish(self.output, {"collection_timestamp_seconds": NOW})
      lookup.assert_not_called()

  def test_missing_account_refuses_non_root_parent(self):
    with patch.object(collect.pwd, "getpwnam", side_effect=KeyError("prometheus")):
      with self.assertRaisesRegex(ValueError, "Missing Prometheus account"):
        collect.publish(self.output, {})
    self.assertFalse(self.output.exists())

  def test_replaced_directory_is_not_followed(self):
    outside = self.base / "outside"
    outside.mkdir()
    with self.assertRaises(ValueError):
      with collect.output_directory(self.output) as (fd, attached):
        self.leaf.rename(self.parent / "old")
        self.leaf.symlink_to(outside, target_is_directory=True)
        attached()
    self.assertFalse((outside / self.output.name).exists())
    with self.assertRaises(OSError):
      collect.publish(self.output, {"collection_timestamp_seconds": NOW})

  def test_writable_directory_refused(self):
    self.leaf.chmod(0o777)
    with self.assertRaises(ValueError):
      collect.publish(self.output, {})
    self.leaf.chmod(0o755)
    self.parent.chmod(0o777)
    with self.assertRaises(ValueError):
      collect.publish(self.output, {})

  def test_symlink_output_refused(self):
    outside = self.base / "outside"
    outside.write_text("unchanged")
    self.output.symlink_to(outside)
    with self.assertRaises(ValueError):
      collect.publish(self.output, {})
    self.assertEqual(outside.read_text(), "unchanged")


if __name__ == "__main__":
  unittest.main()
