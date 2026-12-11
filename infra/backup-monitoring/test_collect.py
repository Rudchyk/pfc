"""DB-free collector behavior with synthetic systemd snapshots."""
import datetime
import json
from pathlib import Path
import tempfile
import unittest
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


class CollectorTest(unittest.TestCase):
  def metrics(self, status=STATUS, before=None, after=None, timer=TIMER):
    return collect.classify(status, before if before is not None else service(),
                            after if after is not None else service(), timer, NOW)

  def test_success_and_fresh_trigger(self):
    metrics = self.metrics()
    self.assertEqual(metrics["last_run_success"], 1)
    self.assertEqual(metrics["last_run_known"], 1)
    self.assertEqual(metrics["last_trigger_timestamp_seconds"], NOW - 101)

  def test_running_false_is_not_failure(self):
    running = service(ActiveState="activating", ExecMainExitTimestamp="")
    status = dict(STATUS, lastRunSuccess=False, lastSuccessTimestamp=NOW - 86400)
    metrics = self.metrics(status, running, running)
    self.assertEqual(metrics["running"], 1)
    self.assertNotIn("last_run_success", metrics)
    self.assertEqual(metrics["last_success_timestamp_seconds"], NOW - 86400)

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

  def test_untrusted_status_and_duplicates(self):
    with tempfile.TemporaryDirectory() as directory:
      file = Path(directory) / "status.json"
      file.write_text(json.dumps(STATUS))
      file.chmod(0o600)
      with patch.object(collect, "trusted_directory"), patch.object(collect.os, "fstat") as fake:
        from types import SimpleNamespace
        import stat
        fake.return_value = SimpleNamespace(st_uid=0, st_gid=0, st_mode=stat.S_IFREG | 0o600,
                                            st_nlink=1, st_size=100)
        self.assertEqual(collect.read_status(file, NOW), STATUS)
        for raw in ('{"lastRunTimestamp":1,"lastRunTimestamp":2}', json.dumps(dict(STATUS, lastRunSuccess=1)),
                    json.dumps(dict(STATUS, lastRunTimestamp=NOW + 1)), "x" * 4097):
          file.write_text(raw)
          with self.assertRaises(ValueError):
            collect.read_status(file, NOW)
      symlink = Path(directory) / "link"
      symlink.symlink_to(file)
      with patch.object(collect, "trusted_directory"), self.assertRaises(OSError):
        collect.read_status(symlink, NOW)

  def test_atomic_output_has_only_fixed_metrics(self):
    with tempfile.TemporaryDirectory() as directory:
      output = Path(directory) / "pfc_backup.prom"
      with patch.object(collect, "trusted_directory"):
        collect.publish(output, self.metrics())
      self.assertEqual(output.stat().st_mode & 0o777, 0o644)
      self.assertIn('pfc_backup_last_run_success{backup="postgres",environment="production"} 1', output.read_text())
      self.assertEqual(list(Path(directory).iterdir()), [output])


if __name__ == "__main__":
  unittest.main()
