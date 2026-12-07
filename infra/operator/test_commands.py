"""DB-free operator interface tests. No root privileges or service changes."""
import base64
import hashlib
import hmac
import json
import os
from pathlib import Path
import sys
import tempfile
import types
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "deploy"))
import commands
from release import Refusal

REV = "a" * 40
OLD = "2026-12-07T09-00-00-000Z_aaaaaaaaaaaa"
NEW = "2026-12-07T10-00-00-000Z_aaaaaaaaaaaa"


class OperatorTest(unittest.TestCase):
  def test_scram_verifier_and_independent_salts(self):
    password = "a test password % @ : !"
    value = commands.verifier(password)
    algorithm, params, keys = value.split("$")
    self.assertEqual(algorithm, "SCRAM-SHA-256")
    iterations, salt = params.split(":")
    stored, server = keys.split(":")
    salted = hashlib.pbkdf2_hmac("sha256", password.encode(), base64.b64decode(salt), int(iterations))
    self.assertEqual(base64.b64decode(stored), hashlib.sha256(hmac.digest(salted, b"Client Key", "sha256")).digest())
    self.assertEqual(base64.b64decode(server), hmac.digest(salted, b"Server Key", "sha256"))
    self.assertNotEqual(commands.verifier(password), value)

  def setUp(self):
    temp = tempfile.TemporaryDirectory()
    self.addCleanup(temp.cleanup)
    self.home = Path(temp.name)
    uid = os.getuid()
    if uid == 0:
      self.skipTest("Delivery access tests require unprivileged fixture ownership")
    user = types.SimpleNamespace(pw_uid=uid, pw_dir=str(self.home))
    for mock in [patch.object(commands.pwd, "getpwnam", return_value=user),
                 patch.dict(os.environ, {"SUDO_USER": "fixture", "SUDO_UID": str(uid)})]:
      mock.start()
      self.addCleanup(mock.stop)

  def publish(self, name, release, kind="web", digest=None):
    directory = self.home / ("pfc-delivery." + name)
    directory.mkdir(mode=0o700)
    data = release.encode()
    (directory / commands.ARTIFACTS[kind]).write_bytes(data)
    receipt = {"kind": kind, "release": release, "revision": REV,
               "sha256": digest or hashlib.sha256(data).hexdigest()}
    (directory / "delivery.json").write_text(json.dumps(receipt))
    return directory

  def test_latest_and_pinned_kind(self):
    self.publish("Abc123", OLD)
    self.publish("Def456", NEW)
    self.publish("Ghi789", NEW, "db-toolkit")
    incomplete = self.home / "pfc-delivery.Incomp"
    incomplete.mkdir(mode=0o700)
    with commands.delivery("web") as (receipt, archive):
      self.assertEqual(receipt["release"], NEW)
      self.assertEqual(archive.read(), NEW.encode())
    with commands.delivery("web", OLD) as (receipt, _):
      self.assertEqual(receipt["release"], OLD)
    with commands.delivery("db-toolkit", revision=REV) as (receipt, _):
      self.assertEqual(receipt["kind"], "db-toolkit")
    with self.assertRaises(Refusal), commands.delivery("db-toolkit", revision="b" * 40):
      pass

  def test_conflicts_and_symlinks_refused(self):
    self.publish("Abc123", NEW)
    conflicting = self.publish("Def456", NEW, digest="b" * 64)
    with self.assertRaises(Refusal), commands.delivery("web"):
      pass
    (conflicting / "delivery.json").unlink()
    directory = self.home / "pfc-delivery.Abc123"
    archive = directory / commands.ARTIFACTS["web"]
    archive.unlink()
    archive.symlink_to("/etc/passwd")
    with self.assertRaises(OSError), commands.delivery("web"):
      pass

  def test_plan_check_never_writes(self):
    plan = {"status": {"pending": ["example"]}, "backupRequired": True}
    with patch.object(commands, "db_cli", return_value=plan) as cli:
      self.assertEqual(commands.migrate("pfc_staging", 5432, {}, Path("."), True), plan)
      cli.assert_called_once_with("pfc_staging", 5432, {}, Path("."), "plan")

  def test_existing_release_pending_migrations_refused(self):
    plan = {"status": {"pending": ["example"]}}
    import contextlib
    @contextlib.contextmanager
    def delivery(kind, *args, **kwargs):
      yield {"release": NEW, "revision": REV, "sha256": "a" * 64}, None
    from unittest.mock import MagicMock
    deployer = MagicMock()
    deployer.selected.return_value = OLD
    deployer.pending.exists.return_value = False
    with patch.object(commands, "delivery", delivery), patch.object(commands, "approve"), \
         patch.object(commands, "toolkit"), patch.object(commands, "db_cli", return_value=plan), \
         patch.object(commands.engine, "Deployment", return_value=deployer):
      with self.assertRaisesRegex(Refusal, "compatible migration window"):
        commands.deploy("pfc_staging", 5432, None, False)
      deployer.install.assert_not_called()
      deployer.activation.assert_not_called()


if __name__ == "__main__":
  unittest.main()
