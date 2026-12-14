#!/usr/bin/python3 -I
"""Independent production offsite lifecycle. No database connection."""
import argparse
import contextlib
import datetime
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import time

sys.path.insert(0, "/usr/local/libexec/pfc")

STATE = Path("/srv/pfc/production/offsite")
DATABASE = "pfc_prod"
HOST = "pfc-production"
TAG = "pfc-postgres-production"
CANDIDATE = "pfc-postgres-candidate"
AGE = 30 * 3600
ID = re.compile(r"[a-f0-9]{64}")
ARCHIVE = re.compile(r"pfc_prod_(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z)_[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.dump")
REPOSITORY = re.compile(r"rclone:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+(?:/[A-Za-z0-9_-]+)*")
STATUS_KEYS = {"lastRunTimestamp", "lastRunSuccess", "lastSuccessTimestamp", "sourceTimestamp"}


class Refusal(ValueError):
  pass


def require(condition, message):
  if not condition:
    raise Refusal(message)


def unique(pairs):
  result = dict(pairs)
  require(len(result) == len(pairs), "Duplicate JSON key")
  return result


def private_file(path, uid=0, gid=0, maximum=65536):
  fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
  with os.fdopen(fd, "rb") as stream:
    info = os.fstat(stream.fileno())
    require(stat.S_ISREG(info.st_mode) and info.st_uid == uid and info.st_gid == gid
            and info.st_nlink == 1 and stat.S_IMODE(info.st_mode) == 0o600
            and 0 < info.st_size <= maximum, "Unexpected private file contract")
    data = stream.read(maximum + 1)
    require(len(data) <= maximum, "Private file exceeds limit")
    return data


def load_json(path, uid=0, gid=0):
  return json.loads(private_file(path, uid, gid), object_pairs_hook=unique)


def atomic_json(path, value):
  fd, tmp = tempfile.mkstemp(prefix=".offsite-", dir=path.parent)
  try:
    with os.fdopen(fd, "w") as stream:
      json.dump(value, stream, sort_keys=True)
      stream.write("\n")
      stream.flush()
      os.fsync(stream.fileno())
    os.replace(tmp, path)
    directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
      os.fsync(directory)
    finally:
      os.close(directory)
  finally:
    Path(tmp).unlink(missing_ok=True)


def config(state, uid=0, gid=0):
  value = load_json(state / "config.json", uid, gid)
  require(isinstance(value, dict) and set(value) == {"repository", "repositoryId", "keepDaily", "keepWeekly", "keepMonthly"},
          "Invalid offsite configuration")
  require(isinstance(value["repository"], str) and REPOSITORY.fullmatch(value["repository"])
          and isinstance(value["repositoryId"], str) and ID.fullmatch(value["repositoryId"]),
          "A dedicated rclone repository and exact repository ID are required")
  for key in ("keepDaily", "keepWeekly", "keepMonthly"):
    require(type(value[key]) is int and 1 <= value[key] <= 365, "Invalid retention policy")
  password = private_file(state / "restic-password", uid, gid, 4096)
  require(len(password.rstrip(b"\n")) >= 32, "Repository password is too short")
  del password
  private_file(state / "rclone.conf", uid, gid, 1024 * 1024)
  return value


def read_status(path, now, uid=0, gid=0):
  try:
    status = load_json(path, uid, gid)
  except FileNotFoundError:
    return {"lastSuccessTimestamp": None, "sourceTimestamp": None}
  require(isinstance(status, dict) and set(status) == STATUS_KEYS, "Invalid offsite status")
  run, success, last, source = (status[k] for k in ("lastRunTimestamp", "lastRunSuccess", "lastSuccessTimestamp", "sourceTimestamp"))
  require(type(run) is int and 0 < run <= now and type(success) is bool
          and ((last is None and source is None and not success)
               or (type(last) is int and type(source) is int and 0 < source <= last <= now
                   and (last >= run if success else last <= run))), "Invalid offsite status")
  return status


@contextlib.contextmanager
def operation_lock(state, uid=0, gid=0):
  fd = os.open(state / ".offsite.lock", os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
  try:
    info = os.fstat(fd)
    require(stat.S_ISREG(info.st_mode) and info.st_uid == uid and info.st_gid == gid
            and info.st_nlink == 1 and stat.S_IMODE(info.st_mode) == 0o600, "Unexpected offsite lock")
    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    yield
  finally:
    os.close(fd)


def archive_timestamp(name):
  match = ARCHIVE.fullmatch(name)
  require(match is not None, "Unexpected regular archive name")
  stamp = datetime.datetime.strptime(match[1], "%Y-%m-%dT%H-%M-%S-%fZ")
  return int(stamp.replace(tzinfo=datetime.timezone.utc).timestamp())


@contextlib.contextmanager
def source_directory(db_root, uid, gid):
  """Pin each DB-account-owned directory. Never follow symlinks as root."""
  flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
  base = os.open(db_root, flags)
  with contextlib.ExitStack() as stack:
    stack.callback(os.close, base)
    for component in ("backups", "regular", DATABASE):
      base = os.open(component, flags, dir_fd=base)
      stack.callback(os.close, base)
      info = os.fstat(base)
      require(info.st_uid == uid and info.st_gid == gid and stat.S_IMODE(info.st_mode) == 0o700,
              "Unexpected regular archive directory")
    yield base


@contextlib.contextmanager
def source_file(directory, name, uid, gid):
  fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
  with os.fdopen(fd, "rb") as stream:
    info = os.fstat(stream.fileno())
    require(stat.S_ISREG(info.st_mode) and info.st_uid == uid and info.st_gid == gid
            and info.st_nlink == 1 and stat.S_IMODE(info.st_mode) == 0o600 and info.st_size > 0,
            "Unexpected regular archive file")
    yield stream
    end = os.fstat(stream.fileno())
    require((info.st_size, info.st_mtime_ns, info.st_ctime_ns) == (end.st_size, end.st_mtime_ns, end.st_ctime_ns),
            "Regular archive changed during read")


def copy_latest(db_root, payload, uid, gid, now):
  with source_directory(db_root, uid, gid) as directory:
    names = set()
    for entry in os.listdir(directory):
      name = entry.removesuffix(".sha256")
      if name.endswith(".dump"):
        archive_timestamp(name)
        names.add(name)
    require(names, "No production regular archive")
    ordered = sorted(names, reverse=True)
    name = ordered[0]
    stamp = archive_timestamp(name)
    require(len(ordered) == 1 or ARCHIVE.fullmatch(name)[1] != ARCHIVE.fullmatch(ordered[1])[1], "Ambiguous latest archive")
    require(0 <= now - stamp <= AGE, "Latest archive is stale or future-dated")
    with source_file(directory, name + ".sha256", uid, gid) as stream:
      expected = stream.read(1025)
      require(len(expected) <= 1024, "Oversized checksum")
    digest = hashlib.sha256()
    with source_file(directory, name, uid, gid) as source, (payload / name).open("xb") as output:
      while chunk := source.read(1024 * 1024):
        digest.update(chunk)
        output.write(chunk)
      output.flush()
      os.fsync(output.fileno())
    checksum = f"{digest.hexdigest()}  {name}\n".encode()
    require(expected == checksum, "Regular archive checksum mismatch")
    (payload / (name + ".sha256")).write_bytes(checksum)
    metadata = {"format": 1, "database": DATABASE, "archive": name, "sha256": digest.hexdigest(),
                "sourceTimestamp": stamp}
    atomic_json(payload / "recovery.json", metadata)
    return metadata


def verify_payload(payload, uid=0, gid=0):
  metadata = load_json(payload / "recovery.json", uid, gid)
  require(isinstance(metadata, dict) and set(metadata) == {"format", "database", "archive", "sha256", "sourceTimestamp"}
          and type(metadata["format"]) is int and metadata["format"] == 1 and metadata["database"] == DATABASE
          and isinstance(metadata["archive"], str) and isinstance(metadata["sha256"], str)
          and ID.fullmatch(metadata["sha256"]) and type(metadata["sourceTimestamp"]) is int and archive_timestamp(metadata["archive"]) == metadata["sourceTimestamp"],
          "Unexpected recovery metadata")
  name = metadata["archive"]
  require(set(os.listdir(payload)) == {name, name + ".sha256", "recovery.json"}, "Unexpected recovery payload")
  require(private_file(payload / (name + ".sha256"), uid, gid, 1024)
          == f'{metadata["sha256"]}  {name}\n'.encode(), "Recovery sidecar mismatch")
  directory = os.open(payload, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
  try:
    digest = hashlib.sha256()
    with source_file(directory, name, uid, gid) as stream:
      while chunk := stream.read(1024 * 1024):
        digest.update(chunk)
    require(digest.hexdigest() == metadata["sha256"], "Recovery checksum mismatch")
  finally:
    os.close(directory)
  return metadata


def catalog(file):
  subprocess.run(["/usr/bin/pg_restore", "--list", str(file)], env={"PATH": "/usr/bin:/bin", "LC_ALL": "C"},
                 stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                 check=True, timeout=300)


class Restic:
  def __init__(self, state, settings, run=subprocess.run):
    self.state, self.settings, self.run = state, settings, run
    self.env = {"PATH": "/usr/bin:/bin", "HOME": str(state), "LC_ALL": "C", "TZ": "UTC",
                "RCLONE_CONFIG": str(state / "rclone.conf"), "RESTIC_CACHE_DIR": str(state / "cache")}

  def command(self, *args, cwd=None, timeout=3600):
    result = self.run(["/usr/bin/restic", "--repo", self.settings["repository"],
                       "--password-file", str(self.state / "restic-password"),
                       "-o", "rclone.program=/usr/bin/rclone", *args], env=self.env,
                      cwd=cwd or self.state, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                      stderr=subprocess.DEVNULL, text=True, check=False, timeout=timeout)
    require(result.returncode == 0, "Restic command failed (exit " + str(result.returncode) + ")")
    return result.stdout

  def verify(self):
    value = json.loads(self.command("cat", "config", timeout=120), object_pairs_hook=unique)
    require(isinstance(value, dict) and value.get("id") == self.settings["repositoryId"],
            "Unexpected Restic repository identity")

  def backup(self, payload):
    lines = self.command("backup", "--json", "--host", HOST, "--tag", CANDIDATE,
                         ".", cwd=payload).splitlines()
    summaries = [item for line in lines if (item := json.loads(line)).get("message_type") == "summary"]
    require(len(summaries) == 1 and isinstance(summaries[0].get("snapshot_id"), str)
            and ID.fullmatch(summaries[0]["snapshot_id"]), "Missing exact snapshot identity")
    snapshot = summaries[0]["snapshot_id"]
    self.command("check")
    # Only complete, checked snapshots are eligible for retention. Failed
    # candidate snapshots are retained for explicit operator inspection.
    self.command("tag", "--add", TAG, "--remove", CANDIDATE, snapshot)

  def snapshots(self):
    value = json.loads(self.command("snapshots", "--json", "--host", HOST, "--tag", TAG))
    require(isinstance(value, list) and all(isinstance(x, dict) and isinstance(x.get("id"), str)
            and ID.fullmatch(x["id"]) and x.get("hostname") == HOST and TAG in x.get("tags", [])
            and CANDIDATE not in x.get("tags", []) for x in value), "Unexpected snapshot inventory")
    return value

  def retention(self):
    # Never delete automatically. The plan uses only successful tagged snapshots.
    return self.command("forget", "--dry-run", "--json", "--host", HOST, "--tag", TAG, "--group-by", "host,tags",
                        "--keep-last", "1", "--keep-daily", str(self.settings["keepDaily"]),
                        "--keep-weekly", str(self.settings["keepWeekly"]),
                        "--keep-monthly", str(self.settings["keepMonthly"]))

  def restore(self, snapshot, target):
    require(ID.fullmatch(snapshot) and any(x["id"] == snapshot for x in self.snapshots()),
            "Snapshot is not an accepted production offsite snapshot")
    self.command("restore", snapshot, "--verify", "--target", str(target))


def scheduled(state, db_root, uid, gid, source_lock, backend_factory, check_catalog=catalog,
              now=lambda: int(time.time()), owner_uid=0, owner_gid=0):
  status_path = state / "backup-status.json"
  started = now()
  previous = read_status(status_path, started, owner_uid, owner_gid)
  status = {"lastRunTimestamp": started, "lastRunSuccess": False,
            "lastSuccessTimestamp": previous["lastSuccessTimestamp"], "sourceTimestamp": previous["sourceTimestamp"]}
  atomic_json(status_path, status)
  # Keep the local backup lock only while copying the immutable verified pair.
  # A slow upload must not block local backup or database migration operations.
  with tempfile.TemporaryDirectory(prefix="upload-", dir=state) as temp:
    payload = Path(temp)
    with source_lock():
      metadata = copy_latest(db_root, payload, uid, gid, now())
    check_catalog(payload / metadata["archive"])
    backend = backend_factory()
    backend.verify()
    backend.backup(payload)
  status.update(lastRunSuccess=True, lastSuccessTimestamp=now(), sourceTimestamp=metadata["sourceTimestamp"])
  atomic_json(status_path, status)


def restore_payload(state, backend, snapshot, check_catalog=catalog, uid=0, gid=0):
  target = Path(tempfile.mkdtemp(prefix="recovery-", dir=state))
  try:
    backend.restore(snapshot, target)
    # Restic may restore the source root's mode. It was private when staged.
    info = target.lstat()
    require(stat.S_ISDIR(info.st_mode) and info.st_uid == uid and info.st_gid == gid
            and stat.S_IMODE(info.st_mode) == 0o700, "Unexpected restored directory")
    metadata = verify_payload(target, uid, gid)
    check_catalog(target / metadata["archive"])
    return target
  except BaseException:
    shutil.rmtree(target)
    raise


def main():
  import commands
  import release as engine
  os.umask(0o077)
  parser = argparse.ArgumentParser(allow_abbrev=False)
  parser.add_argument("action", choices=["scheduled", "check", "retention-plan", "restore"])
  parser.add_argument("--snapshot")
  args = parser.parse_args()
  require((args.action == "restore") == bool(args.snapshot), "Restore requires an explicit snapshot")
  engine.verify_platform("shared")
  engine.protected_dir(STATE)
  info = STATE.lstat()
  require(info.st_gid == 0 and stat.S_IMODE(info.st_mode) == 0o700, "Unexpected offsite state directory")

  def backend():
    return Restic(STATE, config(STATE))

  with operation_lock(STATE):
    require(not os.path.lexists(STATE.parent / "infra/offsite-backup/pending.json"),
            "Interrupted offsite infrastructure operation")
    require((STATE.parent / "infra/offsite-backup/current.json").is_file(), "Offsite scope is not installed")
    if args.action == "scheduled":
      root, account = commands.paths(DATABASE)
      @contextlib.contextmanager
      def source_lock():
        with commands.lock(DATABASE):
          require(not os.path.lexists(root.parent / "infra/backup/pending.json"), "Interrupted local backup infrastructure")
          yield
      scheduled(STATE, root, account.pw_uid, account.pw_gid, source_lock, backend)
    else:
      service = backend()
      service.verify()
      if args.action == "check":
        service.command("check", "--read-data")
      elif args.action == "retention-plan":
        print(service.retention())
      else:
        print(json.dumps({"verifiedRecoveryDirectory": str(restore_payload(STATE, service, args.snapshot))}))


if __name__ == "__main__":
  try:
    main()
  except (Exception, KeyboardInterrupt):
    # Backend output may contain remote URLs/credential details; never print it.
    print("PFC offsite operation failed; inspect private configuration, unit status and approved backend diagnostics.",
          file=sys.stderr)
    sys.exit(1)
