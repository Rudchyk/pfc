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

  def publish_content(self, name, package="todo-example", title="Synthetic", digest=None):
    directory = self.home / ("pfc-content." + name)
    directory.mkdir(mode=0o700)
    data = json.dumps({"manifest": {"id": package, "schemaVersion": 1, "type": "todos"},
                       "data": [{"title": title}]}).encode()
    (directory / "content.json").write_bytes(data)
    receipt = {"kind": "content", "package": package,
               "sha256": digest or hashlib.sha256(data).hexdigest()}
    (directory / "delivery.json").write_text(json.dumps(receipt))
    return directory, receipt

  def test_content_stages_private_copy_and_cleans_on_failure(self):
    upload, receipt = self.publish_content("Abc123")
    root = self.home / "db"
    root.mkdir()
    account = types.SimpleNamespace(pw_uid=os.getuid(), pw_gid=os.getgid())
    with patch.object(commands, "paths", return_value=(root, account)):
      with commands.staged_content("pfc_staging", "todo-example", None) as (private, package):
        self.assertEqual(private.stat().st_mode & 0o777, 0o700)
        self.assertEqual((package / "manifest.json").stat().st_mode & 0o777, 0o600)
        self.assertEqual(json.loads((package / "manifest.json").read_text())["id"], "todo-example")
      self.assertFalse(private.exists())
      with self.assertRaises(RuntimeError):
        with commands.staged_content("pfc_staging", "todo-example", receipt["sha256"]) as (private, _):
          raise RuntimeError("failed import")
      self.assertFalse(private.exists())
      self.assertTrue(upload.exists())

  def test_content_checksum_conflicts_and_links_refused(self):
    upload, receipt = self.publish_content("Abc123")
    other, _ = self.publish_content("Def456", title="Different")
    with self.assertRaisesRegex(Refusal, "Multiple content versions"):
      with commands.staged_content("pfc_staging", "todo-example", None):
        pass
    (upload / "content.json").write_bytes(b"corrupt")
    with self.assertRaisesRegex(Refusal, "checksum mismatch"):
      with commands.staged_content("pfc_staging", "todo-example", receipt["sha256"]):
        pass
    (other / "content.json").unlink()
    (other / "content.json").symlink_to("/etc/passwd")
    with self.assertRaises(OSError):
      commands.remove_content_delivery("todo-example", None)
    self.assertTrue(upload.exists())

  def test_remove_content_is_package_scoped_and_requires_approval(self):
    upload, _ = self.publish_content("Abc123")
    duplicate, _ = self.publish_content("Def456")
    other, _ = self.publish_content("Ghi789", package="another")
    web = self.publish("Jkl012", NEW)
    (upload / "unrelated").write_text("keep")
    with patch.object(commands, "approve") as approve:
      with self.assertRaisesRegex(Refusal, "Unexpected content delivery"):
        commands.remove_content_delivery("todo-example", None)
      approve.assert_not_called()
      (upload / "unrelated").unlink()
      commands.remove_content_delivery("todo-example", None)
      approve.assert_called_once()
      commands.remove_content_delivery("todo-example", None)
    self.assertFalse(upload.exists())
    self.assertFalse(duplicate.exists())
    self.assertTrue(other.exists())
    self.assertTrue(web.exists())

  def test_plan_check_never_writes(self):
    plan = {"status": {"pending": ["example"]}, "backupRequired": True}
    with patch.object(commands, "db_cli", return_value=plan) as cli:
      self.assertEqual(commands.migrate("pfc_staging", 5432, {}, Path("."), True), plan)
      cli.assert_called_once_with("pfc_staging", 5432, {}, Path("."), "plan")

  def test_deploy_accepts_cold_previous_without_starting_it(self):
    import contextlib
    from unittest.mock import MagicMock
    @contextlib.contextmanager
    def delivery(kind, *args, **kwargs):
      yield {"release": NEW, "revision": REV, "sha256": "a" * 64}, None
    deployer = MagicMock()
    deployer.selected.return_value = OLD
    deployer.pending.exists.return_value = False
    deployer.previous_mode.return_value = "cold"
    deployer.install.return_value = {"installed": NEW}
    deployer.activation.return_value = {"active": NEW}
    with patch.object(commands, "delivery", delivery), patch.object(commands, "approve"), \
         patch.object(commands, "toolkit"), patch.object(commands, "db_cli", return_value={"status": {"pending": []}}), \
         patch.object(commands, "migrate"), patch.object(commands.engine, "Deployment", return_value=deployer):
      commands.deploy("pfc_staging", 5432, None, False)
      deployer.previous_mode.assert_called_once_with(OLD)
      deployer.healthy.assert_not_called()
      deployer.system.assert_not_called()
      deployer.activation.assert_called_once_with(NEW)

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
