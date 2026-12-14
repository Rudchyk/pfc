"""Synthetic-only offsite tests; no PostgreSQL or external remote."""
import contextlib
import datetime
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

import offsite

NOW = 1796952000
UID, GID = os.getuid(), os.getgid()
REPO_ID = "a" * 64
SNAPSHOT = "b" * 64


class FakeBackend:
  def __init__(self, root):
    self.root = root
    self.fail = False

  def verify(self):
    pass

  def backup(self, payload):
    if self.fail:
      raise offsite.Refusal("synthetic upload failure")
    self.metadata = offsite.verify_payload(payload, UID, GID)
    shutil.copytree(payload, self.root, dirs_exist_ok=True)

  def restore(self, snapshot, target):
    if snapshot != SNAPSHOT:
      raise offsite.Refusal("unknown snapshot")
    shutil.copytree(self.root, target, dirs_exist_ok=True)


class OffsiteTest(unittest.TestCase):
  def setUp(self):
    old_umask = os.umask(0o077)
    self.addCleanup(os.umask, old_umask)
    temp = tempfile.TemporaryDirectory()
    self.addCleanup(temp.cleanup)
    self.root = Path(temp.name)
    self.state = self.root / "state"
    self.state.mkdir()
    self.db = self.root / "db"
    self.archives = self.db / "backups/regular/pfc_prod"
    self.archives.mkdir(parents=True)
    self.backend = FakeBackend(self.root / "repository")
    self.catalogs = []

  def archive(self, stamp=NOW - 600, suffix="a", content=b"synthetic database archive"):
    date = datetime.datetime.fromtimestamp(stamp, datetime.timezone.utc).strftime("%Y-%m-%dT%H-%M-%S-000Z")
    name = f"pfc_prod_{date}_{suffix * 8}-{suffix * 4}-{suffix * 4}-{suffix * 4}-{suffix * 12}.dump"
    path = self.archives / name
    path.write_bytes(content)
    path.with_suffix(".dump.sha256").write_text(f"{hashlib.sha256(content).hexdigest()}  {name}\n")
    return path

  def run_backup(self):
    offsite.scheduled(self.state, self.db, UID, GID, contextlib.nullcontext,
                     lambda: self.backend, self.catalogs.append, now=lambda: NOW,
                     owner_uid=UID, owner_gid=GID)

  def status(self):
    return offsite.read_status(self.state / "backup-status.json", NOW, UID, GID)

  def test_backup_and_verified_file_restore(self):
    self.archive(NOW - 1000)
    newest = self.archive()
    self.run_backup()
    self.assertEqual(self.status(), {"lastRunTimestamp": NOW, "lastRunSuccess": True,
                                     "lastSuccessTimestamp": NOW, "sourceTimestamp": NOW - 600})
    self.assertEqual(len(self.catalogs), 1)
    self.assertEqual(list(self.state.glob("upload-*")), [])
    path = offsite.restore_payload(self.state, self.backend, SNAPSHOT, self.catalogs.append, UID, GID)
    self.assertEqual((path / newest.name).read_bytes(), newest.read_bytes())
    self.assertEqual(len(self.catalogs), 2)

  def test_failed_upload_preserves_last_verified_source(self):
    self.archive(NOW - 1000)
    self.run_backup()
    self.archive()
    self.backend.fail = True
    with self.assertRaises(offsite.Refusal):
      self.run_backup()
    self.assertFalse(self.status()["lastRunSuccess"])
    self.assertEqual(self.status()["lastSuccessTimestamp"], NOW)
    self.assertEqual(self.status()["sourceTimestamp"], NOW - 1000)
    self.assertEqual(list(self.state.glob("upload-*")), [])

  def test_newest_corrupt_does_not_fall_back(self):
    self.archive(NOW - 1000)
    self.archive().write_bytes(b"modified")
    with self.assertRaisesRegex(offsite.Refusal, "checksum mismatch"):
      self.run_backup()
    self.assertIsNone(self.status()["lastSuccessTimestamp"])

  def test_stale_and_future_refused(self):
    old = self.archive(NOW - offsite.AGE - 1)
    with self.assertRaisesRegex(offsite.Refusal, "stale or future"):
      self.run_backup()
    old.unlink()
    old.with_suffix(".dump.sha256").unlink()
    self.archive(NOW + 1)
    with self.assertRaisesRegex(offsite.Refusal, "stale or future"):
      self.run_backup()

  def test_same_timestamp_is_ambiguous(self):
    self.archive(suffix="a")
    self.archive(suffix="b")
    with self.assertRaisesRegex(offsite.Refusal, "Ambiguous"):
      self.run_backup()

  def test_symlink_and_hardlink_refused(self):
    newest = self.archive()
    outside = self.root / "outside"
    outside.write_bytes(newest.read_bytes())
    newest.unlink()
    newest.symlink_to(outside)
    with self.assertRaises(OSError):
      self.run_backup()
    newest.unlink()
    os.link(outside, newest)
    with self.assertRaisesRegex(offsite.Refusal, "Unexpected regular archive file"):
      self.run_backup()

  def test_incomplete_pair_is_refused(self):
    self.archive(NOW - 2000)
    latest = self.archive()
    latest.with_suffix(".dump.sha256").unlink()
    with self.assertRaises(FileNotFoundError):
      self.run_backup()

  def test_tampered_restore_is_removed(self):
    path = self.archive()
    self.run_backup()
    (self.backend.root / path.name).write_bytes(b"tampered")
    with self.assertRaisesRegex(offsite.Refusal, "Recovery checksum"):
      offsite.restore_payload(self.state, self.backend, SNAPSHOT, self.catalogs.append, UID, GID)
    self.assertEqual(list(self.state.glob("recovery-*")), [])

  def test_nonblocking_operation_lock(self):
    with offsite.operation_lock(self.state, UID, GID):
      with self.assertRaises(BlockingIOError):
        with offsite.operation_lock(self.state, UID, GID):
          self.fail("Concurrent offsite operation")

  def test_configuration_is_private_and_pinned(self):
    settings = {"repository": "rclone:pfc-offsite:pfc/production/postgres",
                "repositoryId": REPO_ID, "keepDaily": 30, "keepWeekly": 8, "keepMonthly": 12}
    offsite.atomic_json(self.state / "config.json", settings)
    (self.state / "restic-password").write_text("synthetic-test-only-" + "x" * 32)
    (self.state / "rclone.conf").write_text("[synthetic]\ntype = local\n")
    self.assertEqual(offsite.config(self.state, UID, GID), settings)
    (self.state / "restic-password").chmod(0o644)
    with self.assertRaises(offsite.Refusal):
      offsite.config(self.state, UID, GID)


class ResticContractTest(unittest.TestCase):
  def test_pin_candidate_check_promotion_and_retention_plan(self):
    calls = []
    def run(args, **kwargs):
      calls.append((args, kwargs))
      if "cat" in args:
        output = json.dumps({"id": REPO_ID})
      elif "backup" in args:
        output = json.dumps({"message_type": "summary", "snapshot_id": SNAPSHOT})
      else:
        output = "[]"
      return subprocess.CompletedProcess(args, 0, output)
    settings = {"repository": "rclone:synthetic:synthetic-only", "repositoryId": REPO_ID,
                "keepDaily": 30, "keepWeekly": 8, "keepMonthly": 12}
    service = offsite.Restic(Path("/synthetic-fixture"), settings, run)
    service.verify()
    service.backup(Path("/synthetic-fixture/payload"))
    service.retention()
    commands = [args[7:] for args, _ in calls]
    self.assertEqual([args[0] for args in commands], ["cat", "backup", "check", "tag", "forget"])
    self.assertIn(offsite.CANDIDATE, commands[1])
    self.assertIn("--dry-run", commands[4])
    self.assertNotIn("--prune", commands[4])
    self.assertTrue(all("GOOGLE_APPLICATION_CREDENTIALS" not in kwargs["env"] for _, kwargs in calls))
    settings["repositoryId"] = "c" * 64
    with self.assertRaisesRegex(offsite.Refusal, "identity"):
      service.verify()

  def test_partial_backup_exit_is_failure_without_check_or_tag(self):
    calls = []
    def run(args, **kwargs):
      calls.append(args)
      return subprocess.CompletedProcess(args, 3, "")
    service = offsite.Restic(Path("/synthetic-fixture"), {"repository": "rclone:synthetic:synthetic-only"}, run)
    with self.assertRaisesRegex(offsite.Refusal, "exit 3"):
      service.backup(Path("/synthetic-fixture/payload"))
    self.assertEqual(len(calls), 1)


@unittest.skipUnless(Path("/usr/bin/restic").is_file() and Path("/usr/bin/rclone").is_file(),
                     "Restic and rclone are required for local synthetic integration")
class LocalResticIntegrationTest(unittest.TestCase):
  def test_encrypted_local_remote_round_trip(self):
    old_umask = os.umask(0o077)
    self.addCleanup(os.umask, old_umask)
    with tempfile.TemporaryDirectory() as temp:
      state = Path(temp) / "private"
      state.mkdir()
      remote = Path(temp) / "synthetic-repository"
      (state / "rclone.conf").write_text("[synthetic]\ntype = local\n")
      (state / "restic-password").write_text("synthetic-local-fixture-only-" + "x" * 32)
      settings = {"repository": "rclone:synthetic:" + str(remote),
                  "keepDaily": 30, "keepWeekly": 8, "keepMonthly": 12}
      backend = offsite.Restic(state, settings)
      backend.command("init")
      settings["repositoryId"] = json.loads(backend.command("cat", "config"))["id"]
      backend.verify()
      db = Path(temp) / "db"
      archives = db / "backups/regular/pfc_prod"
      archives.mkdir(parents=True)
      payload = state / "payload"
      payload.mkdir()
      stamp = datetime.datetime.fromtimestamp(NOW - 600, datetime.timezone.utc).strftime("%Y-%m-%dT%H-%M-%S-000Z")
      name = f"pfc_prod_{stamp}_aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.dump"
      data = b"PFC-synthetic-encrypted-payload-not-real-data-" * 100
      (archives / name).write_bytes(data)
      (archives / (name + ".sha256")).write_text(f"{hashlib.sha256(data).hexdigest()}  {name}\n")
      offsite.copy_latest(db, payload, UID, GID, NOW)
      backend.backup(payload)
      snapshots = backend.snapshots()
      self.assertEqual(len(snapshots), 1)
      restored = offsite.restore_payload(state, backend, snapshots[0]["id"], lambda _: None, UID, GID)
      self.assertEqual((restored / name).read_bytes(), data)
      backend.command("check", "--read-data")
      backend.retention()
      self.assertEqual(len(backend.snapshots()), 1)
      self.assertFalse(any(data in file.read_bytes() for file in remote.rglob("*") if file.is_file()))


if __name__ == "__main__":
  unittest.main()
