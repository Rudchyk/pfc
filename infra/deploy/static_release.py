#!/usr/bin/python3
"""Trusted static-release engine, independent of Node, databases and systemd."""
import contextlib
import fcntl
import gzip
import hashlib
import io
import http.client
import json
import os
from pathlib import Path
import re
import stat
import socket
import shutil
import ssl
import tempfile
import zlib

import release as engine

require = engine.require
MAX_BYTES = 16 * 1024 * 1024
ARCHIVE = "astro-static.tar.gz"
INSTALL = ".pfc-install.json"
FILES = {"release.json", "site/index.html", "site/about/index.html", "site/404.html",
         "site/favicon.svg", "site/apple-touch-icon.png", "site/robots.txt"}
DIRS = {".", "site", "site/about"}
HOSTS = {"staging": "pfc-astro-staging.viking-r.pp.ua",
         "production": "pfc-astro.viking-r.pp.ua"}
UID, GID = 0, 0
ORIGIN_CERT = Path("/etc/ssl/cloudflare/viking-r-pp-ua/origin.pem")


def digest(data):
  return hashlib.sha256(data).hexdigest()


def octal(field):
  value = field.rstrip(b"\x00 ").lstrip(b" ")
  require(re.fullmatch(rb"[0-7]+", value), "Invalid static tar numeric field")
  return int(value, 8)


def read_archive(data, release, revision, sha256):
  """Accept only the same bounded, short-name GNU/USTAR contract as the local runner."""
  expected = engine.identity("astro", release, revision)
  require(isinstance(sha256, str) and engine.DIGEST.fullmatch(sha256)
          and 0 < len(data) <= MAX_BYTES and digest(data) == sha256,
          "Static archive checksum/size mismatch")
  try:
    with gzip.GzipFile(fileobj=io.BytesIO(data)) as stream:
      tar = stream.read(MAX_BYTES + 1)
  except (OSError, EOFError, zlib.error):
    raise engine.Refusal("Invalid static gzip") from None
  require(len(tar) <= MAX_BYTES and len(tar) % 512 == 0, "Invalid static tar size")
  files, dirs = {}, set()
  offset = 0
  while offset + 512 <= len(tar):
    header = tar[offset:offset + 512]
    if not any(header):
      break
    magic = header[257:265]
    require(magic == b"ustar  \x00" or
            (magic == b"ustar\x0000" and not any(header[345:500])),
            "Unsupported static tar format/prefix")
    require(sum(header[:148]) + 8 * 32 + sum(header[156:]) == octal(header[148:156]),
            "Static tar header checksum mismatch")
    require(not any(header[157:257]), "Static tar links refused")
    name_bytes = header[:100]
    end = name_bytes.find(b"\x00")
    require(end > 0 and not any(name_bytes[end:]), "Invalid static tar name")
    name = name_bytes[:end].decode("latin1")
    member_type = header[156]
    if name == "./":
      name = "."
    elif name.startswith("./"):
      name = name[2:]
    if member_type == ord("5") and name.endswith("/"):
      name = name[:-1]
    size = octal(header[124:136])
    require(offset + 512 + size <= len(tar), "Invalid static tar member size")
    require(name not in files and name not in dirs, "Duplicate static tar entry")
    if member_type == ord("5"):
      require(size == 0 and name in DIRS, "Unexpected static tar directory")
      dirs.add(name)
    else:
      require(member_type in (0, ord("0")) and size > 0 and name in FILES,
              "Unexpected/nonregular static tar file")
      files[name] = tar[offset + 512:offset + 512 + size]
    offset += 512 + ((size + 511) // 512) * 512
  require(len(tar) - offset >= 1024 and not any(tar[offset:]), "Invalid static tar terminator")
  require(set(files) == FILES and dirs == DIRS, "Missing static tar members")
  identity = json.dumps({"app": "astro", "revision": revision, "release": release},
                        separators=(",", ":")).encode() + b"\n"
  require(files["release.json"] == identity, "Embedded static identity mismatch")
  return {**expected, "sha256": sha256}, files


def read_stream(stream):
  data = bytearray()
  while chunk := stream.read(1024 * 1024):
    data.extend(chunk)
    require(len(data) <= MAX_BYTES, "Static archive too large")
  return bytes(data)


def owned_directory(path, mode):
  info = path.lstat()
  require(stat.S_ISDIR(info.st_mode) and info.st_uid == UID and info.st_gid == GID
          and stat.S_IMODE(info.st_mode) == mode, "Untrusted static directory")


def read_owned(path, mode, limit=MAX_BYTES):
  fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
  with os.fdopen(fd, "rb") as stream:
    info = os.fstat(stream.fileno())
    require(stat.S_ISREG(info.st_mode) and info.st_uid == UID and info.st_gid == GID
            and info.st_nlink == 1 and stat.S_IMODE(info.st_mode) == mode
            and 0 < info.st_size <= limit, "Untrusted static file")
    data = stream.read(limit + 1)
    require(len(data) == info.st_size, "Static file size changed")
    return data


def write_new(path, data, mode):
  with path.open("xb") as stream:
    stream.write(data)
    stream.flush()
    os.fchmod(stream.fileno(), mode)
    os.fsync(stream.fileno())


def write_json(path, value):
  with tempfile.TemporaryDirectory(dir=path.parent, prefix=".record-") as temp:
    source = Path(temp) / "record"
    write_new(source, json.dumps(value, separators=(",", ":")).encode() + b"\n", 0o600)
    os.replace(source, path)
    engine.sync_directory(path.parent)


def exists(path):
  return os.path.lexists(path)


def verify_http(files, request):
  """Match origin status, headers and archived bytes; redirects are never followed."""
  def check(path, status, file=None, mime=None, method="GET"):
    actual, headers, body = request(method, path)
    require(actual == status and headers.get("x-robots-tag") == "noindex, nofollow"
            and headers.get("cache-control") == "no-store"
            and headers.get("x-content-type-options") == "nosniff",
            "Static HTTP status/headers mismatch: " + path)
    if status == 301:
      require(headers.get("location") == "/about/", "Static redirect mismatch")
    if file:
      require(headers.get("content-type", "").split(";")[0] == mime
              and body == files["site/" + file], "Static HTTP bytes/type mismatch: " + path)

  if files is None:
    for path in ("/", "/about/", "/favicon.svg", "/release.json"):
      check(path, 503)
    return
  for path, file, mime in (
      ("/", "index.html", "text/html"),
      ("/about/", "about/index.html", "text/html"),
      ("/favicon.svg", "favicon.svg", "image/svg+xml"),
      ("/apple-touch-icon.png", "apple-touch-icon.png", "image/png"),
      ("/robots.txt", "robots.txt", "text/plain")):
    check(path, 200, file, mime)
  check("/about", 301)
  for path in ("/missing-page/", "/release.json", "/nginx.conf", "/.env", "/404.html",
               "/.pfc-install.json", "/" + ARCHIVE, "/api/version"):
    check(path, 404, "404.html", "text/html")
  check("/", 405, method="POST")


def probe_origin(host, files, cert=ORIGIN_CERT, port=443):
  """Connect only to loopback with the approved SNI and the exact origin TLS leaf.

  The local Cloudflare Origin certificate is the explicit private trust anchor;
  verify its name, validity and exact peer bytes, not public Web PKI or DNS.
  """
  require(host in HOSTS.values(), "Unknown static origin hostname")
  pem = re.search(r"-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----",
                  cert.read_text())
  require(pem is not None, "Missing static origin certificate")
  pinned = ssl.PEM_cert_to_DER_cert(pem.group())
  context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
  context.load_verify_locations(cadata=pem.group())
  context.verify_flags |= ssl.VERIFY_X509_PARTIAL_CHAIN
  context.minimum_version = ssl.TLSVersion.TLSv1_2

  class Connection(http.client.HTTPSConnection):
    def connect(self):
      raw = socket.create_connection(("127.0.0.1", self.port), timeout=self.timeout)
      try:
        self.sock = context.wrap_socket(raw, server_hostname=host)
        require(self.sock.getpeercert(binary_form=True) == pinned, "Unexpected static origin certificate")
      except BaseException:
        raw.close()
        if self.sock:
          self.sock.close()
        raise

  def request(method, path):
    connection = Connection(host, port, timeout=5, context=context)
    try:
      connection.request(method, path, headers={"Host": host, "Accept-Encoding": "identity"})
      response = connection.getresponse()
      headers = {}
      for name, value in response.getheaders():
        key = name.lower()
        headers[key] = headers.get(key, "") + (", " if key in headers else "") + value
      body = response.read(MAX_BYTES + 1)
      require(len(body) <= MAX_BYTES, "Static origin response too large")
      return response.status, headers, body
    except http.client.HTTPException:
      raise engine.Refusal("Invalid static origin HTTP response") from None
    finally:
      connection.close()

  verify_http(files, request)


class StaticDeployment:
  """Only the approved environment/app root; caller serializes privileged operations.

  probe(host, files) checks the actual configured origin. files=None means the
  site must fail closed with no selected release. No service action is invoked.
  """
  def __init__(self, environment, probe=probe_origin, root=Path("/srv/pfc")):
    require(environment in HOSTS, "Unknown static environment")
    self.environment = environment
    self.host = HOSTS[environment]
    self.directory = root / environment / "apps" / "astro"
    self.releases = self.directory / "releases"
    self.current = self.directory / "current"
    self.pending = self.directory / ".deploy-pending.json"
    self.probe = probe

  @contextlib.contextmanager
  def lock(self):
    engine.protected_dir(self.releases)
    owned_directory(self.directory, 0o755)
    owned_directory(self.releases, 0o755)
    fd = os.open(self.directory / ".deploy.lock", os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    try:
      info = os.fstat(fd)
      require(stat.S_ISREG(info.st_mode) and info.st_uid == UID and info.st_gid == GID
              and info.st_nlink == 1 and stat.S_IMODE(info.st_mode) == 0o600, "Untrusted static lock")
      try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
      except BlockingIOError:
        raise engine.Refusal("Static deployment already in progress") from None
      yield
    finally:
      os.close(fd)

  def verified(self, release):
    require(engine.valid_release(release), "Invalid static release ID")
    base = self.releases / release
    engine.protected_dir(self.releases)
    owned_directory(base, 0o555)
    for directory in ("site", "site/about"):
      owned_directory(base / directory, 0o555)
    # Exact tree, with the archive and trusted receipt kept above the public root.
    require({p.name for p in base.iterdir()} == {"release.json", "site", ARCHIVE, INSTALL}
            and {p.name for p in (base / "site").iterdir()} ==
            {"index.html", "about", "404.html", "favicon.svg", "apple-touch-icon.png", "robots.txt"}
            and {p.name for p in (base / "site/about").iterdir()} == {"index.html"},
            "Installed static tree differs")
    meta = json.loads(read_owned(base / INSTALL, 0o400, 4096))
    require(isinstance(meta, dict) and set(meta) == {"app", "release", "revision", "sha256"},
            "Invalid static install receipt")
    expected, files = read_archive(read_owned(base / ARCHIVE, 0o400),
                                   release, meta["revision"], meta["sha256"])
    require(meta == expected, "Static install receipt mismatch")
    for name, data in files.items():
      require(read_owned(base / name, 0o400 if name == "release.json" else 0o444) == data,
              "Installed static file differs: " + name)
    return meta, files

  def install(self, release, revision, sha256, stream):
    require(not exists(self.pending), "Interrupted static activation; recover first")
    data = read_stream(stream)
    meta, files = read_archive(data, release, revision, sha256)
    target = self.releases / release
    engine.protected_dir(self.releases)
    if exists(target):
      require(self.verified(release)[0] == meta, "Existing static release differs")
      return {"installed": meta, "unchanged": True}
    payload = Path(tempfile.mkdtemp(dir=self.releases, prefix=".install-"))
    try:
      (payload / "site").mkdir(mode=0o755)
      (payload / "site/about").mkdir(mode=0o755)
      for name, body in files.items():
        write_new(payload / name, body, 0o400 if name == "release.json" else 0o444)
      write_new(payload / ARCHIVE, data, 0o400)
      write_new(payload / INSTALL, json.dumps(meta, separators=(",", ":")).encode() + b"\n", 0o400)
      for directory in (payload / "site/about", payload / "site", payload):
        directory.chmod(0o555)
        engine.sync_directory(directory)
      # Same-parent rename publishes the already immutable tree atomically.
      payload.rename(target)
      engine.sync_directory(self.releases)
    finally:
      if payload.exists():
        for directory in (payload, payload / "site", payload / "site/about"):
          if directory.is_dir():
            directory.chmod(0o755)
        shutil.rmtree(payload)
    require(self.verified(release)[0] == meta, "Published static release differs")
    return {"installed": meta, "unchanged": False}

  def selected(self):
    if not exists(self.current):
      return None
    info = self.current.lstat()
    require(stat.S_ISLNK(info.st_mode) and info.st_uid == UID and info.st_gid == GID,
            "Invalid static current pointer")
    target = os.readlink(self.current)
    require(target.startswith("releases/") and engine.valid_release(target[9:]),
            "Invalid static current path")
    return target[9:]

  def point(self, release):
    self.selected()  # Never replace an unknown file or foreign link.
    if release is None:
      self.current.unlink(missing_ok=True)
    else:
      self.verified(release)
      with tempfile.TemporaryDirectory(dir=self.directory, prefix=".switch-") as temp:
        link = Path(temp) / "current"
        link.symlink_to("releases/" + release)
        os.replace(link, self.current)
    engine.sync_directory(self.directory)

  def healthy(self, release):
    files = self.verified(release)[1] if release else None
    self.probe(self.host, files)

  def pending_record(self):
    record = json.loads(read_owned(self.pending, 0o600, 4096))
    require(isinstance(record, dict) and set(record) == {"previous", "target", "restore"}
            and (record["previous"] is None or engine.valid_release(record["previous"]))
            and engine.valid_release(record["target"]) and type(record["restore"]) is bool
            and (not record["restore"] or record["previous"] is not None),
            "Invalid static pending record")
    return record

  def clear_pending(self):
    self.pending.unlink()
    engine.sync_directory(self.directory)

  def recover(self):
    record = self.pending_record()
    require(self.selected() in (None, record["previous"], record["target"]),
            "Static pointer changed outside pending operation")
    if record["restore"]:
      try:
        self.point(record["previous"])
        self.healthy(record["previous"])
      except (engine.Refusal, OSError, ValueError, EOFError):
        pass
      else:
        self.clear_pending()
        return "restored"
    # No usable previous release. Remove only the managed static pointer and
    # require the actual origin to fail closed; retain journal if unverified.
    self.point(None)
    self.healthy(None)
    self.clear_pending()
    return "unselected"

  def activation(self, target, rollback=False):
    require(not exists(self.pending), "Interrupted static activation; use recover")
    meta, _ = self.verified(target)
    previous = self.selected()
    try:
      self.healthy(previous)
      restore = previous is not None
    except (engine.Refusal, OSError, ValueError, EOFError):
      require(rollback and previous is not None and target != previous,
              "Current static origin not verified; refuse activation")
      restore = False
    if previous == target:
      return {"active": meta, "unchanged": True}
    write_json(self.pending, {"previous": previous, "target": target, "restore": restore})
    try:
      self.point(target)
      self.healthy(target)
    except (engine.Refusal, OSError, ValueError, EOFError):
      outcome = self.recover()
      raise engine.Refusal("Static activation failed; recovery=" + outcome) from None
    self.clear_pending()
    return {"active": meta, "unchanged": False}

  def status(self):
    current = self.selected()
    meta = self.verified(current)[0] if current else None
    healthy = False
    origin_verified = False
    try:
      self.healthy(current)
      origin_verified = True
      healthy = current is not None and not exists(self.pending)
    except (engine.Refusal, OSError, ValueError, EOFError):
      pass
    return {"environment": self.environment, "current": meta, "healthy": healthy,
            "originVerified": origin_verified,
            "pending": self.pending_record() if exists(self.pending) else None}
