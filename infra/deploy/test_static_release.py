"""Disposable DB-free Astro archive, transaction and origin contract tests."""
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch

import release as engine
import static_release as static

REV = "a" * 40
FIRST = "2026-12-14T15-23-45-222Z_aaaaaaaaaaaa"
SECOND = "2026-12-14T15-24-45-222Z_aaaaaaaaaaaa"


def entries(release):
  identity = json.dumps({"app": "astro", "revision": REV, "release": release},
                        separators=(",", ":")).encode() + b"\n"
  return {name: (identity if name == "release.json" else (release + ":" + name).encode())
          for name in static.FILES}


def archive(release, files=None, extra=None, dirs=static.DIRS, format=tarfile.GNU_FORMAT):
  output = io.BytesIO()
  with tarfile.open(fileobj=output, mode="w:gz", format=format) as tar:
    for name in sorted(dirs):
      info = tarfile.TarInfo("./" if name == "." else "./" + name)
      info.type = tarfile.DIRTYPE
      tar.addfile(info)
    for name, body in (entries(release) if files is None else files).items():
      info = tarfile.TarInfo("./" + name)
      info.size = len(body)
      tar.addfile(info, io.BytesIO(body))
    if extra:
      tar.addfile(extra)
  return output.getvalue()


def checked(data, release=FIRST):
  return static.read_archive(data, release, REV, hashlib.sha256(data).hexdigest())


class ArchiveTest(unittest.TestCase):
  def test_gnu_and_ustar_exact_bytes(self):
    for format in (tarfile.GNU_FORMAT, tarfile.USTAR_FORMAT):
      meta, files = checked(archive(FIRST, format=format))
      self.assertEqual(files, entries(FIRST))
      self.assertEqual(meta["release"], FIRST)

  def test_wrong_digest_identity_missing_extra_duplicate_and_unsafe_members(self):
    data = archive(FIRST)
    with self.assertRaises(engine.Refusal):
      static.read_archive(data, FIRST, REV, "f" * 64)
    for paths in (
      {**entries(FIRST), "site/.env": b"private"},
      {**entries(FIRST), "site/../release.json": b"escape"},
      {**entries(FIRST), "/outside": b"escape"},
      {name: body for name, body in entries(FIRST).items() if name != "site/index.html"},
      {**entries(FIRST), "release.json": entries(SECOND)["release.json"]},
    ):
      with self.assertRaises(engine.Refusal):
        checked(archive(FIRST, files=paths))
    for name, kind in (
      ("./site/index.html", tarfile.REGTYPE),
      ("./site", tarfile.DIRTYPE),
      ("./site/escape", tarfile.SYMTYPE),
      ("./site/escape", tarfile.LNKTYPE),
      ("./site/device", tarfile.CHRTYPE),
      ("./site/" + "x" * 110, tarfile.REGTYPE),
    ):
      info = tarfile.TarInfo(name)
      info.type = kind
      if kind in (tarfile.SYMTYPE, tarfile.LNKTYPE):
        info.linkname = "/etc/passwd"
      with self.assertRaises(engine.Refusal):
        checked(archive(FIRST, extra=info))
    with self.assertRaises(engine.Refusal):
      checked(archive(FIRST, dirs={".", "site"}))
    with self.assertRaises(engine.Refusal):
      checked(archive(SECOND))

  def test_damage_expansion_and_terminator(self):
    data = gzip.decompress(archive(FIRST))
    for bad in (b"bad gzip", gzip.compress(b"x" * (static.MAX_BYTES + 1)),
                gzip.compress(data[:512]), gzip.compress(b"x" + data[1:]),
                gzip.compress(data + b"x" * 512)):
      with self.assertRaises(engine.Refusal):
        checked(bad)


class InstallTest(unittest.TestCase):
  def setUp(self):
    self.temp = tempfile.TemporaryDirectory()
    self.root = Path(self.temp.name)
    self.addCleanup(self.temp.cleanup)
    self.addCleanup(self.writable)
    # Only the protected-parent check and expected filesystem owner are adapted to the
    # unprivileged disposable filesystem. All actual file modes/links/bytes are checked.
    for mock in (patch.object(engine, "protected_dir"), patch.object(static, "UID", os.getuid()),
                 patch.object(static, "GID", os.getgid())):
      mock.start()
      self.addCleanup(mock.stop)
    self.fail_targets = set()
    self.probes = []
    self.deployment = static.StaticDeployment("staging", self.probe, self.root)
    self.deployment.releases.mkdir(parents=True)
    self.deployment.directory.chmod(0o755)
    self.deployment.releases.chmod(0o755)

  def writable(self):
    for path in self.root.rglob("*"):
      if path.is_dir() and not path.is_symlink():
        path.chmod(0o755)

  def probe(self, host, files):
    # The probe's expectation must be the actually selected filesystem, not only a label.
    self.assertEqual(host, static.HOSTS["staging"])
    selected = self.deployment.selected()
    self.probes.append(selected)
    if files is not None:
      self.assertEqual(files, entries(selected))
    else:
      self.assertIsNone(selected)
    if selected in self.fail_targets:
      raise engine.Refusal("Origin failed")

  def install(self, name, data=None):
    data = archive(name) if data is None else data
    return self.deployment.install(name, REV, hashlib.sha256(data).hexdigest(), io.BytesIO(data))

  def test_install_exact_immutable_tree_idempotent_and_unselected(self):
    data = archive(FIRST)
    with self.deployment.lock():
      self.assertFalse(self.install(FIRST, data)["unchanged"])
      self.assertTrue(self.install(FIRST, data)["unchanged"])
      self.assertIsNone(self.deployment.selected())
      base = self.deployment.releases / FIRST
      self.assertEqual((base / static.ARCHIVE).read_bytes(), data)
      self.assertEqual(self.deployment.verified(FIRST)[1], entries(FIRST))
      self.assertEqual((base / "site/index.html").stat().st_mode & 0o777, 0o444)
      self.assertEqual((base / static.ARCHIVE).stat().st_mode & 0o777, 0o400)
      self.assertFalse((base / "site/release.json").exists())
      with self.assertRaises(engine.Refusal):
        self.install(FIRST, archive(FIRST, files={**entries(FIRST), "site/index.html": b"other"}))
    self.assertEqual(self.probes, [])

  def test_bad_install_and_drift_never_replace_existing(self):
    with self.deployment.lock():
      with self.assertRaises(engine.Refusal):
        self.install(FIRST, archive(SECOND))
      self.assertEqual(list(self.deployment.releases.iterdir()), [])
      self.install(FIRST)
      base = self.deployment.releases / FIRST
      page = base / "site/index.html"
      page.chmod(0o644)
      page.write_bytes(b"changed")
      page.chmod(0o444)
      with self.assertRaises(engine.Refusal):
        self.deployment.verified(FIRST)
      with self.assertRaises(engine.Refusal):
        self.deployment.activation(FIRST)
      self.assertIsNone(self.deployment.selected())

  def test_links_and_unexpected_installed_tree_are_refused(self):
    self.install(FIRST)
    base = self.deployment.releases / FIRST
    site = base / "site"
    site.chmod(0o755)
    (site / "index.html").unlink()
    (site / "index.html").symlink_to("/etc/passwd")
    site.chmod(0o555)
    with self.assertRaises(OSError):
      self.deployment.verified(FIRST)
    site.chmod(0o755)
    (site / "index.html").unlink()
    (site / "index.html").write_bytes(entries(FIRST)["site/index.html"])
    (site / "index.html").chmod(0o444)
    (site / "extra").write_bytes(b"extra")
    site.chmod(0o555)
    with self.assertRaises(engine.Refusal):
      self.deployment.verified(FIRST)

  def test_activate_and_explicit_rollback_retain_both_releases_and_isolation(self):
    self.install(FIRST)
    self.install(SECOND)
    with self.deployment.lock():
      self.assertFalse(self.deployment.activation(FIRST)["unchanged"])
      self.assertTrue(self.deployment.activation(FIRST)["unchanged"])
      self.assertFalse(self.deployment.activation(SECOND)["unchanged"])
      self.assertEqual(os.readlink(self.deployment.current), "releases/" + SECOND)
      self.deployment.activation(FIRST, rollback=True)
      self.assertTrue(self.deployment.status()["healthy"])
    self.assertEqual(self.deployment.selected(), FIRST)
    self.assertEqual({p.name for p in self.deployment.releases.iterdir()}, {FIRST, SECOND})
    self.assertFalse((self.root / "production").exists())
    self.assertFalse((self.root / "staging/apps/web").exists())

  def test_explicit_rollback_from_unhealthy_current_and_pending_status(self):
    self.install(FIRST)
    self.install(SECOND)
    with self.deployment.lock():
      self.deployment.activation(FIRST)
      self.deployment.activation(SECOND)
      self.fail_targets = {SECOND}
      self.assertFalse(self.deployment.status()["healthy"])
      with self.assertRaises(engine.Refusal):
        self.deployment.activation(FIRST)
      self.deployment.activation(FIRST, rollback=True)
      self.assertTrue(self.deployment.status()["healthy"])
      static.write_json(self.deployment.pending, {"previous": FIRST, "target": SECOND, "restore": True})
      status = self.deployment.status()
      self.assertTrue(status["originVerified"])
      self.assertFalse(status["healthy"])
      self.assertIsNotNone(status["pending"])
      self.assertEqual(self.deployment.recover(), "restored")

  def test_failed_activation_restores_verified_prior_and_first_failure_unselects(self):
    self.install(FIRST)
    self.install(SECOND)
    with self.deployment.lock():
      self.fail_targets = {FIRST}
      with self.assertRaisesRegex(engine.Refusal, "recovery=unselected"):
        self.deployment.activation(FIRST)
      self.assertIsNone(self.deployment.selected())
      self.assertFalse(self.deployment.pending.exists())
      self.fail_targets.clear()
      self.deployment.activation(FIRST)
      self.fail_targets = {SECOND}
      with self.assertRaisesRegex(engine.Refusal, "recovery=restored"):
        self.deployment.activation(SECOND)
      self.assertEqual(self.deployment.selected(), FIRST)
      self.assertFalse(self.deployment.pending.exists())

  def test_failed_recovery_retains_journal_and_refuses_further_installs(self):
    self.install(FIRST)
    self.deployment.activation(FIRST)
    self.install(SECOND)
    original = self.probe
    def fail_after_switch(host, files):
      if self.deployment.selected() == SECOND:
        self.fail_targets.update({FIRST, SECOND, None})
      original(host, files)
    self.deployment.probe = fail_after_switch
    with self.assertRaises(engine.Refusal):
      self.deployment.activation(SECOND)
    self.assertIsNone(self.deployment.selected())
    self.assertTrue(self.deployment.pending.exists())
    with self.assertRaises(engine.Refusal):
      self.install(FIRST)
    self.fail_targets.clear()
    self.assertEqual(self.deployment.recover(), "restored")
    self.assertEqual(self.deployment.selected(), FIRST)
    self.assertFalse(self.deployment.pending.exists())

  def test_explicit_recovery_and_first_activation_requires_live_fail_closed_vhost(self):
    self.install(FIRST)
    self.install(SECOND)
    self.fail_targets = {None}
    with self.assertRaises(engine.Refusal):
      self.deployment.activation(FIRST)
    self.assertIsNone(self.deployment.selected())
    self.fail_targets.clear()
    self.deployment.activation(FIRST)
    static.write_json(self.deployment.pending, {"previous": FIRST, "target": SECOND, "restore": True})
    self.deployment.point(SECOND)
    with self.assertRaises(engine.Refusal):
      self.deployment.activation(SECOND)
    self.assertEqual(self.deployment.recover(), "restored")
    self.assertEqual(self.deployment.selected(), FIRST)

  def test_lock_contention_and_nonmanaged_pointer(self):
    with self.deployment.lock():
      with self.assertRaises(engine.Refusal):
        with self.deployment.lock():
          self.fail("second lock acquired")
    self.install(FIRST)
    self.deployment.current.symlink_to("../../other")
    with self.assertRaises(engine.Refusal):
      self.deployment.activation(FIRST)
    self.assertEqual(os.readlink(self.deployment.current), "../../other")


class HttpTest(unittest.TestCase):
  def test_exact_bytes_headers_methods_and_unselected(self):
    files = entries(FIRST)
    route_files = {
      "/": ("index.html", "text/html"), "/about/": ("about/index.html", "text/html"),
      "/favicon.svg": ("favicon.svg", "image/svg+xml"),
      "/apple-touch-icon.png": ("apple-touch-icon.png", "image/png"),
      "/robots.txt": ("robots.txt", "text/plain")}
    def response(method, path):
      status = 405 if method == "POST" else 301 if path == "/about" else 200 if path in route_files else 404
      file, mime = route_files.get(path, ("404.html", "text/html"))
      return status, {"x-robots-tag": "noindex, nofollow", "cache-control": "no-store",
                      "x-content-type-options": "nosniff", "location": "/about/",
                      "content-type": mime}, files["site/" + file]
    static.verify_http(files, response)
    for failure in ("bytes", "headers", "redirect", "status", "metadata"):
      def invalid(method, path):
        code, headers, body = response(method, path)
        if failure == "bytes" and path == "/":
          body = b"wrong"
        elif failure == "headers" and path == "/":
          headers.pop("x-robots-tag")
        elif failure == "redirect" and path == "/about":
          headers["location"] = "https://unrelated.invalid/"
        elif failure == "status" and path == "/missing-page/":
          code = 200
        elif failure == "metadata" and path == "/" + static.ARCHIVE:
          code = 200
        return code, headers, body
      with self.assertRaises(engine.Refusal):
        static.verify_http(files, invalid)
    static.verify_http(None, lambda *_: (503, response("GET", "/")[1], b""))
    with self.assertRaises(engine.Refusal):
      static.verify_http(None, response)


if __name__ == "__main__":
  unittest.main()
