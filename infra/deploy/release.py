#!/usr/bin/python3
"""Trusted server release installer. Never execute anything from an upload as root."""
import argparse
import contextlib
import fcntl
import hashlib
import http.client
import json
import os
import pathlib
import platform
import posixpath
import pwd
import re
import shutil
import socket
import stat
import subprocess
import sys
import tarfile
import tempfile
import time

RELEASE = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z_[a-f0-9]{12}")
REVISION = re.compile(r"[a-f0-9]{40}")
DIGEST = re.compile(r"[a-f0-9]{64}")
# Explicit app contracts; future apps add their own entrypoint, health and service mapping.
APPS = {
  "web": {
    "entrypoint": "apps/web/server.js",
    "identity": "apps/web/release.json",
    "directories": ["apps/web/public", "apps/web/.next/static"],
    "ports": {"staging": 7101, "production": 7100},
    "health": "http",
  },
}
NODE_MINIMUM = (24, 23, 0)
MAX_ARCHIVE = 512 * 1024 * 1024
MAX_EXPANDED = 2 * 1024 * 1024 * 1024
MAX_ENTRIES = 100000


class Refusal(Exception):
  pass


def require(condition, message):
  if not condition:
    raise Refusal(message)


def valid_release(name):
  return isinstance(name, str) and RELEASE.fullmatch(name)


def identity(app, release, revision):
  require(valid_release(release) and isinstance(revision, str)
          and REVISION.fullmatch(revision) and release.endswith("_" + revision[:12]),
          "Invalid release identity")
  return {"app": app, "release": release, "revision": revision}


def safe_name(name):
  require(not name.startswith("/") and "\\" not in name and "\x00" not in name,
          "Unsafe archive path")
  parts = name.split("/")
  require(".." not in parts, "Archive traversal")
  return posixpath.normpath(name)


def safe_link(name, target):
  require(target and not target.startswith("/") and "\\" not in target
          and "\x00" not in target, "Unsafe symlink")
  path = posixpath.normpath(posixpath.join(posixpath.dirname(name), target))
  require(path != ".." and not path.startswith("../"), "External symlink")
  return path


def extract_archive(archive, dest):
  # Validate all paths before writing. Never delegate ownership/mode handling to tar.
  with tarfile.open(archive, "r:gz") as tar:
    entries = {}
    expanded = 0
    for member in tar:
      name = safe_name(member.name)
      if name == ".":
        require(member.isdir(), "Invalid archive root")
        continue
      require(name not in entries and name != ".pfc-install.json", "Duplicate/reserved archive path")
      require(member.isdir() or member.isfile() or member.issym() or member.islnk(),
              "Unsupported archive member")
      require(not member.issparse(), "Sparse archive member")
      expanded += member.size
      require(expanded <= MAX_EXPANDED and len(entries) < MAX_ENTRIES, "Archive limits exceeded")
      entries[name] = member
    for name, member in entries.items():
      for parent in pathlib.PurePosixPath(name).parents:
        parent = str(parent)
        require(parent not in entries or entries[parent].isdir(), "Non-directory archive ancestor")
      if member.issym():
        safe_link(name, member.linkname)
      if member.islnk():
        target = safe_name(member.linkname)
        require(target in entries and entries[target].isfile(), "Invalid hardlink target")
    for name, member in entries.items():
      path = dest / name
      path.parent.mkdir(parents=True, exist_ok=True)
      if member.isdir():
        path.mkdir(exist_ok=True)
      elif member.isfile():
        with tar.extractfile(member) as source, path.open("xb") as output:
          shutil.copyfileobj(source, output)
        path.chmod(0o555 if member.mode & 0o111 else 0o444)
    for name, member in entries.items():
      path = dest / name
      if member.islnk():
        os.link(dest / safe_name(member.linkname), path)
      elif member.issym():
        path.symlink_to(member.linkname)
    for name, member in entries.items():
      if member.issym():
        # Resolve chains too; no dangling, looping or external links.
        require((dest / name).resolve(strict=True).is_relative_to(dest), "External symlink chain")


def protected_dir(path):
  for part in [path, *path.parents]:
    info = part.lstat()
    require(stat.S_ISDIR(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o022,
            "Untrusted deployment directory")


def sync_directory(path):
  fd = os.open(path, os.O_DIRECTORY)
  try:
    os.fsync(fd)
  finally:
    os.close(fd)


def regular(path):
  return stat.S_ISREG(path.lstat().st_mode)


def command(*args):
  result = subprocess.run(args, capture_output=True, text=True, timeout=45, check=False)
  require(result.returncode == 0, "Command failed: " + args[0] + " " + args[1])
  return result.stdout.strip()


def node_supported(version):
  match = re.fullmatch(r"v(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})", version)
  if match is None:
    return False
  actual = tuple(map(int, match.groups()))
  return actual[0] == NODE_MINIMUM[0] and actual >= NODE_MINIMUM


def verify_platform(host):
  require(os.geteuid() == 0, "Run installed tool as root")
  require(socket.gethostname() == host, "Target hostname mismatch")
  require(platform.system() == "Linux" and platform.machine() == "x86_64", "Requires Linux/amd64")
  libc, version = platform.libc_ver()
  require(libc == "glibc" and tuple(map(int, version.split("."))) >= (2, 36),
          "Requires glibc >= 2.36")
  require(pathlib.Path("/proc/1/comm").read_text().strip() == "systemd", "Requires systemd")


def verify_host(host):
  verify_platform(host)
  require(node_supported(command("/usr/bin/node", "--version")),
          "Requires Node >=24.23.0 <25 at /usr/bin/node")


class Deployment:
  def __init__(self, environment, app, root=pathlib.Path("/srv/pfc")):
    self.environment = environment
    self.app = app
    self.contract = APPS[app]
    self.directory = root / environment / "apps" / app
    self.config = root / environment / "shared" / "config" / (app + ".env")
    self.releases = self.directory / "releases"
    self.current = self.directory / "current"
    self.pending = self.directory / ".deploy-pending.json"
    self.service = f"pfc-{app}-{environment}.service"
    self.account = f"pfc-{app}-{environment}"
    self.port = self.contract.get("ports", {}).get(environment)

  @contextlib.contextmanager
  def lock(self, allow_infra_pending=False):
    protected_dir(self.releases)
    fd = os.open(self.directory / ".deploy.lock", os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    try:
      info = os.fstat(fd)
      require(stat.S_ISREG(info.st_mode) and info.st_uid == 0 and stat.S_IMODE(info.st_mode) == 0o600,
              "Untrusted deployment lock")
      try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
      except BlockingIOError:
        raise Refusal("Deployment already in progress") from None
      if not allow_infra_pending:
        require(not os.path.lexists(self.directory.parents[1] / "infra/pending.json")
                and not os.path.lexists(self.directory.parents[1] / "infra/uninstall-pending.json")
                and not os.path.lexists(pathlib.Path("/usr/local/libexec/pfc/infra-operator/pending.json")),
                "Interrupted infra operation; recover before deployment")
      yield
    finally:
      os.close(fd)

  def metadata(self, release):
    require(valid_release(release), "Invalid release ID")
    path = self.releases / release
    protected_dir(path)
    file = path / ".pfc-install.json"
    require(regular(file), "Missing installation metadata")
    meta = json.loads(file.read_text())
    expected = identity(self.app, release, meta["revision"])
    require(meta == {**expected, "sha256": meta["sha256"]} and DIGEST.fullmatch(meta["sha256"]),
            "Invalid install metadata")
    self.validate_payload(path, expected)
    return meta

  def validate_payload(self, path, expected):
    for relative in [self.contract["entrypoint"], self.contract["identity"]]:
      entry = path / relative
      require(entry.resolve(strict=True).is_relative_to(path) and regular(entry), "Missing entrypoint/identity")
    for relative in self.contract["directories"]:
      entry = path / relative
      require(entry.resolve(strict=True).is_relative_to(path) and entry.is_dir(), "Missing assets")
    require(json.loads((path / self.contract["identity"]).read_text()) == expected,
            "Embedded artifact identity mismatch")

  def install(self, release, revision, digest, stream):
    expected = identity(self.app, release, revision)
    require(DIGEST.fullmatch(digest), "Invalid SHA-256")
    require(not self.pending.exists(), "Interrupted activation; resolve before install")
    target = self.releases / release
    with tempfile.TemporaryDirectory(dir=self.releases, prefix=".install-") as temp:
      temp = pathlib.Path(temp)
      archive = temp / "payload.tar.gz"
      hasher = hashlib.sha256()
      size = 0
      with archive.open("xb") as out:
        while chunk := stream.read(1024 * 1024):
          size += len(chunk)
          require(size <= MAX_ARCHIVE, "Archive too large")
          hasher.update(chunk)
          out.write(chunk)
      require(size and hasher.hexdigest() == digest, "Archive checksum mismatch")
      meta = {**expected, "sha256": digest}
      if os.path.lexists(target):
        require(self.metadata(release) == meta, "Existing release differs")
        return {"installed": meta, "unchanged": True}
      payload = temp / "payload"
      payload.mkdir()
      extract_archive(archive, payload)
      self.validate_payload(payload, expected)
      (payload / ".pfc-install.json").write_text(json.dumps(meta) + "\n")
      (payload / ".pfc-install.json").chmod(0o444)
      for directory, _, _ in os.walk(payload, topdown=False):
        if pathlib.Path(directory) != payload:
          pathlib.Path(directory).chmod(0o555)
      # Root owns the 0755 top-level directory; publish atomically.
      payload.rename(target)
      target.chmod(0o555)
      sync_directory(self.releases)
    return {"installed": meta, "unchanged": False}

  def selected(self):
    if not os.path.lexists(self.current):
      return None
    require(self.current.is_symlink(), "Invalid current pointer")
    target = os.readlink(self.current)
    require(target.startswith("releases/") and valid_release(target[9:]), "Invalid current target")
    self.metadata(target[9:])
    return target[9:]

  def point(self, release):
    if release is None:
      self.current.unlink(missing_ok=True)
    else:
      self.metadata(release)
      with tempfile.TemporaryDirectory(dir=self.directory, prefix=".switch-") as temp:
        link = pathlib.Path(temp) / "current"
        link.symlink_to("releases/" + release)
        os.replace(link, self.current)
    sync_directory(self.directory)

  def system(self, action):
    return command("/usr/bin/systemctl", action, self.service)

  def service_state(self):
    output = command("/usr/bin/systemctl", "show", self.service, "-p",
                     "LoadState,ActiveState,SubState,Result,MainPID,User,Group,WorkingDirectory,FragmentPath,NeedDaemonReload")
    values = dict(line.split("=", 1) for line in output.splitlines())
    require(values.get("LoadState") == "loaded" and values.get("User") == self.account
            and values.get("Group") == self.account
            and values.get("WorkingDirectory") == str(self.current)
            and values.get("NeedDaemonReload") == "no"
            and values.get("FragmentPath") == "/etc/systemd/system/" + self.service,
            "Unexpected systemd service contract")
    return values

  def verify_port(self):
    if self.port is None:
      return
    protected_dir(self.config.parent)
    info = self.config.lstat()
    require(stat.S_ISREG(info.st_mode) and info.st_uid == 0 and stat.S_IMODE(info.st_mode) == 0o600,
            "Untrusted runtime config")
    # Match the bootstrap contract without printing any runtime configuration.
    lines = [line for line in self.config.read_text().splitlines() if re.match(r"^\s*PORT\s*=", line)]
    require(lines == ["PORT=" + str(self.port)], "Runtime port differs from approved allocation")

  def process_release(self, state):
    require(state["ActiveState"] == "active" and int(state["MainPID"]) > 0, "Service not active")
    proc = pathlib.Path("/proc") / state["MainPID"]
    user = pwd.getpwnam(self.account)
    require(proc.stat().st_uid == user.pw_uid and proc.stat().st_gid == user.pw_gid,
            "Unexpected service process identity")
    cwd = (proc / "cwd").resolve(strict=True)
    require(cwd != self.releases and cwd.is_relative_to(self.releases), "Process cwd is outside release storage")
    release = cwd.relative_to(self.releases).parts[0]
    self.metadata(release)
    require(cwd in (self.releases / release,
                    (self.releases / release / self.contract["entrypoint"]).parent),
            "Unexpected service process cwd")
    return release

  def healthy(self, release):
    meta = self.metadata(release)
    state = self.service_state()
    require(self.process_release(state) == release, "Process cwd does not match selected release")
    # Non-HTTP apps need their own registered health implementation, never a Web fallback.
    probes = {"http": self.http_health}
    require(self.contract["health"] in probes, "Unsupported application health contract")
    probes[self.contract["health"]](meta, state)

  def verify_listener(self, state):
    listeners = command("/usr/bin/ss", "-H", "-ltnp", "sport", "=", ":" + str(self.port))
    rows = listeners.splitlines()
    require(len(rows) == 1 and rows[0].split()[3] == "127.0.0.1:" + str(self.port)
            and ("pid=" + state["MainPID"] + ",") in rows[0], "Unexpected listener")

  def http_json(self, endpoint):
    connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=3)
    try:
      connection.request("GET", "/api/" + endpoint)
      response = connection.getresponse()
      require(response.status == 200 and response.getheader("Cache-Control") == "no-store",
              "Health/identity rejected: " + endpoint)
      return json.loads(response.read(8193))
    finally:
      connection.close()

  def http_health(self, meta, state):
    self.verify_listener(state)
    expected = {"health/live": {"status": "live"}, "health/ready": {"status": "ready"},
                "version": {key: meta[key] for key in ("app", "release", "revision")}}
    for endpoint, body in expected.items():
      require(self.http_json(endpoint) == body, "Health/identity rejected: " + endpoint)

  def wait_healthy(self, release):
    deadline = time.monotonic() + 40
    while True:
      try:
        self.healthy(release)
        return
      except (Refusal, OSError, ValueError, http.client.HTTPException, subprocess.TimeoutExpired):
        if time.monotonic() >= deadline:
          raise Refusal("Service health/identity verification timed out") from None
        time.sleep(1)

  def verify_cold(self, state):
    require(state["ActiveState"] == "inactive" and state["SubState"] == "dead"
            and state["Result"] == "success" and state["MainPID"] == "0",
            "Staging service is not cleanly stopped")
    require(self.port is None or not command("/usr/bin/ss", "-H", "-ltn", "sport", "=", ":" + str(self.port)),
            "Approved port already in use")

  def previous_mode(self, previous, rollback=False):
    state = self.service_state()
    if previous is None:
      require(state["ActiveState"] == "inactive", "No selected release but service is not inactive")
      require(self.port is None or not command("/usr/bin/ss", "-H", "-ltn", "sport", "=", ":" + str(self.port)),
              "Approved port already in use")
      return "none"
    if self.environment == "staging" and state["ActiveState"] == "inactive":
      self.verify_cold(state)
      return "cold"
    if self.environment == "staging":
      require(state["ActiveState"] == "active" or rollback,
              "Staging service is not active or cleanly stopped")
    try:
      self.healthy(previous)
      return "hot"
    except (Refusal, OSError, ValueError, http.client.HTTPException, subprocess.TimeoutExpired):
      require(rollback, "Previous release is unhealthy; use explicit rollback")
      return "none"

  def record_pending(self, previous, target, cold=False):
    with tempfile.TemporaryDirectory(dir=self.directory, prefix=".pending-") as temp:
      record = pathlib.Path(temp) / "pending.json"
      with record.open("x") as file:
        json.dump({"previous": previous, "target": target, "previousCold": cold}, file)
        file.flush()
        os.fsync(file.fileno())
      os.replace(record, self.pending)
      sync_directory(self.directory)

  def clear_pending(self):
    self.pending.unlink()
    sync_directory(self.directory)

  def stop(self):
    self.system("stop")
    require(self.service_state()["ActiveState"] == "inactive", "Service is not stopped")

  def recover(self, previous, cold=False):
    if cold:
      require(self.environment == "staging" and previous, "Invalid cold recovery target")
      self.metadata(previous)
      self.stop()
      # A failed target can leave a failure result even after being stopped.
      if self.service_state()["Result"] != "success":
        self.system("reset-failed")
      self.verify_cold(self.service_state())
      self.point(previous)
      self.clear_pending()
      return "restored-stopped"
    if previous:
      try:
        self.verify_port()
        self.point(previous)
        self.system("restart")
        self.wait_healthy(previous)
        self.clear_pending()
        return "restored"
      except (Refusal, OSError, ValueError, subprocess.TimeoutExpired):
        pass
    self.stop()
    self.point(None)
    self.clear_pending()
    return "stopped"

  def activation(self, target, rollback=False):
    self.metadata(target)
    self.verify_port()
    require(not self.pending.exists(), "Interrupted activation; use recover")
    previous = self.selected()
    mode = self.previous_mode(previous, rollback)
    if mode == "hot" and previous == target:
      return {"active": self.metadata(target), "unchanged": True}
    if mode == "none":
      previous = None
    cold = mode == "cold"
    self.record_pending(previous, target, cold)
    try:
      self.point(target)
      self.system("restart")
      self.wait_healthy(target)
    except (Refusal, OSError, ValueError, subprocess.TimeoutExpired):
      outcome = self.recover(previous, cold)
      raise Refusal("Activation failed; recovery=" + outcome) from None
    self.clear_pending()
    return {"active": self.metadata(target), "unchanged": False}

  def status(self):
    current = self.selected()
    state = self.service_state()
    healthy = False
    running = None
    reported = None
    if state["ActiveState"] == "active":
      try:
        running = self.metadata(self.process_release(state))
        if self.contract["health"] == "http":
          self.verify_listener(state)
          version = self.http_json("version")
          expected = identity(self.app, version["release"], version["revision"])
          require(version == expected, "Invalid reported release identity")
          reported = expected
      except (Refusal, OSError, ValueError, KeyError, TypeError, IndexError,
              http.client.HTTPException, subprocess.TimeoutExpired):
        pass
    if current:
      try:
        self.healthy(current)
        healthy = True
      except (Refusal, OSError, ValueError, http.client.HTTPException, subprocess.TimeoutExpired):
        pass
    return {"current": self.metadata(current) if current else None, "running": running,
            "reportedIdentity": reported, "service": state, "healthy": healthy,
            "pending": json.loads(self.pending.read_text()) if self.pending.exists() else None}


def main():
  parser = argparse.ArgumentParser(description=__doc__)
  parser.add_argument("operation", choices=["install", "activate", "rollback", "status", "recover"])
  parser.add_argument("--environment", required=True, choices=["staging", "production"])
  parser.add_argument("--app", required=True, choices=APPS)
  parser.add_argument("--host", required=True)
  parser.add_argument("--release")
  parser.add_argument("--revision")
  parser.add_argument("--sha256")
  parser.add_argument("--confirm-compatible", action="store_true")
  parser.add_argument("--stop", action="store_true", help="Recover by stopping without selecting a prior release")
  args = parser.parse_args()
  require(bool(args.release) == (args.operation in ("install", "activate", "rollback")),
          "Exact release required for install/activate/rollback only")
  require(bool(args.revision) == bool(args.sha256) == (args.operation == "install"),
          "Install requires revision and independently trusted SHA-256")
  require(not args.stop or args.operation == "recover", "--stop is only for recovery")
  require(args.confirm_compatible == (args.operation in ("activate", "rollback", "recover") and not args.stop),
          "Activation/recovery requires explicit database compatibility confirmation, or recover --stop")
  verify_host(args.host)
  os.umask(0o022)
  deployment = Deployment(args.environment, args.app)
  with deployment.lock():
    if args.operation == "install":
      result = deployment.install(args.release, args.revision, args.sha256, sys.stdin.buffer)
    elif args.operation in ("activate", "rollback"):
      result = deployment.activation(args.release, args.operation == "rollback")
    elif args.operation == "recover":
      require(deployment.pending.exists(), "No interrupted activation")
      pending = json.loads(deployment.pending.read_text())
      result = {"recovery": deployment.recover(
        None if args.stop else pending["previous"], not args.stop and pending.get("previousCold", False))}
    else:
      result = deployment.status()
  print(json.dumps({"environment": args.environment, "app": args.app, **result}))


if __name__ == "__main__":
  try:
    main()
  except (Refusal, OSError, ValueError, KeyError, TypeError, IndexError, RuntimeError, EOFError, tarfile.TarError,
          subprocess.TimeoutExpired) as error:
    # Never emit raw OS errors or credentials from systemd/HTTP.
    print(json.dumps({"error": str(error) if isinstance(error, Refusal) else "Deployment validation or operation failed"}),
          file=sys.stderr)
    sys.exit(1)
