#!/usr/bin/python3 -I
"""Read-only PFC backup telemetry; does not run or alter backups."""
import argparse
import contextlib
import datetime
import json
import os
from pathlib import Path
import pwd
import secrets
import stat
import subprocess
import time

STATUS = Path("/srv/pfc/production/db/backup-status.json")
OUTPUT = Path("/var/lib/prometheus/node-exporter/pfc_backup.prom")
SERVICE = "pfc-db-backup.service"
TIMER = "pfc-db-backup.timer"
SERVICE_PROPERTIES = ("LoadState", "ActiveState", "Result", "ExecMainCode", "ExecMainStatus",
                      "ExecMainStartTimestamp", "ExecMainExitTimestamp")
TIMER_PROPERTIES = ("LoadState", "ActiveState", "LastTriggerUSec")
LABELS = '{backup="postgres",environment="production"}'
METRIC_HELP = {
  "collection_timestamp_seconds": "Unix time of the latest collection.",
  "status_valid": "Whether the backup status record is valid.",
  "service_state_valid": "Whether the backup service state is consistent.",
  "timer_state_valid": "Whether the backup timer is active with a known trigger.",
  "last_run_known": "Whether the latest completed backup result is known.",
  "last_run_success": "Whether the latest known completed backup succeeded.",
  "last_success_known": "Whether a successful backup timestamp is known.",
  "last_source_timestamp_seconds": "Unix time of the source archive in the last successful offsite backup.",
  "last_success_timestamp_seconds": "Unix time of the last recorded successful backup.",
  "last_attempt_timestamp_seconds": "Unix time of the latest known backup attempt.",
  "last_trigger_timestamp_seconds": "Unix time of the latest backup timer trigger.",
  "running": "Whether the backup service is currently running.",
}


def trusted_directory(path):
  for directory in (path, *path.parents):
    info = directory.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o022:
      raise ValueError("Untrusted directory")


def read_status(path, now, offsite=False):
  trusted_directory(path.parent)
  fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
  with os.fdopen(fd, "rb") as stream:
    info = os.fstat(stream.fileno())
    if (not stat.S_ISREG(info.st_mode) or info.st_uid != 0 or info.st_gid != 0
        or info.st_nlink != 1 or stat.S_IMODE(info.st_mode) != 0o600 or info.st_size > 4096):
      raise ValueError("Untrusted status")
    raw = stream.read(4097)
  if len(raw) > 4096:
    raise ValueError("Oversized status")
  def unique(pairs):
    value = dict(pairs)
    if len(value) != len(pairs):
      raise ValueError("Duplicate status key")
    return value
  value = json.loads(raw, object_pairs_hook=unique)
  keys = {"lastRunTimestamp", "lastRunSuccess", "lastSuccessTimestamp"}
  if offsite:
    keys.add("sourceTimestamp")
  if not isinstance(value, dict) or set(value) != keys:
    raise ValueError("Invalid status schema")
  run, success, last = (value[key] for key in ("lastRunTimestamp", "lastRunSuccess", "lastSuccessTimestamp"))
  if (type(run) is not int or not 0 < run <= now or type(success) is not bool
      or (last is not None and (type(last) is not int or not 0 < last <= now))
      or (success and (last is None or last < run))
      or (not success and last is not None and last > run)):
    raise ValueError("Invalid status values")
  if offsite:
    source = value["sourceTimestamp"]
    if not ((source is None and last is None) or (type(source) is int and last is not None and 0 < source <= last)):
      raise ValueError("Invalid offsite source timestamp")
  return value


def show(unit, properties):
  result = subprocess.run(["/usr/bin/systemctl", "show", "--no-pager", "--property=" + ",".join(properties), unit],
                          env={"PATH": "/usr/bin:/bin", "LC_ALL": "C", "TZ": "UTC"},
                          capture_output=True, text=True, timeout=5, check=True)
  values = dict(line.split("=", 1) for line in result.stdout.splitlines())
  if set(values) != set(properties) or values["LoadState"] != "loaded":
    raise ValueError("Missing systemd properties")
  return values


def timestamp(value, now):
  if value in ("", "n/a"):
    return None
  result = int(datetime.datetime.strptime(value, "%a %Y-%m-%d %H:%M:%S UTC")
               .replace(tzinfo=datetime.timezone.utc).timestamp())
  if not 0 < result <= now:
    raise ValueError("Invalid systemd timestamp")
  return result


def classify(status, before, after, timer, now):
  metrics = {"collection_timestamp_seconds": now, "status_valid": int(status is not None),
             "service_state_valid": 0, "timer_state_valid": 0, "last_run_known": 0,
             "last_success_known": 0}
  if status is not None:
    metrics["last_attempt_timestamp_seconds"] = status["lastRunTimestamp"]
    if status["lastSuccessTimestamp"] is not None:
      metrics["last_success_known"] = 1
      metrics["last_success_timestamp_seconds"] = status["lastSuccessTimestamp"]
      if status.get("sourceTimestamp") is not None:
        metrics["last_source_timestamp_seconds"] = status["sourceTimestamp"]
  if timer:
    try:
      trigger = timestamp(timer["LastTriggerUSec"], now)
      if trigger is not None:
        metrics["last_trigger_timestamp_seconds"] = trigger
      metrics["timer_state_valid"] = int(timer["ActiveState"] == "active" and trigger is not None)
    except (KeyError, ValueError):
      pass
  if not before or before != after:
    return metrics
  try:
    state = after["ActiveState"]
    start = timestamp(after["ExecMainStartTimestamp"], now)
    end = timestamp(after["ExecMainExitTimestamp"], now)
    if state not in ("activating", "active", "deactivating", "inactive", "failed"):
      return metrics
    running = state in ("activating", "active", "deactivating")
    metrics.update(service_state_valid=1, running=int(running))
    if start is not None:
      metrics["last_attempt_timestamp_seconds"] = max(start, metrics.get("last_attempt_timestamp_seconds", 0))
    if running:
      return metrics
    if state == "failed" and after["Result"] != "success":
      metrics.update(last_run_known=1, last_run_success=0)
      return metrics
    if start is None or end is None or end < start:
      return metrics
    if after["Result"] != "success" or after["ExecMainStatus"] != "0" or after["ExecMainCode"] != "1":
      metrics.update(last_run_known=1, last_run_success=0)
    elif (status and status["lastRunSuccess"] and start <= status["lastRunTimestamp"] <= end
          and status["lastRunTimestamp"] <= status["lastSuccessTimestamp"] <= end):
      metrics.update(last_run_known=1, last_run_success=1)
  except (KeyError, ValueError):
    metrics["service_state_valid"] = 0
  return metrics


def safe_read(reader, *args):
  try:
    return reader(*args)
  except (OSError, ValueError, TypeError, subprocess.SubprocessError):
    return None


@contextlib.contextmanager
def output_directory(path):
  """Pin the root-owned textfile directory below the approved Prometheus parent."""
  parent = path.parent.parent
  base = parent.parent
  trusted_directory(base)
  flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
  base_fd = os.open(base, flags)
  try:
    parent_fd = os.open(parent.name, flags, dir_fd=base_fd)
    try:
      info = os.fstat(parent_fd)
      if info.st_mode & 0o022:
        raise ValueError("Untrusted Prometheus parent")
      if (info.st_uid, info.st_gid) != (0, 0):
        try:
          account = pwd.getpwnam("prometheus")
        except KeyError as error:
          raise ValueError("Missing Prometheus account for non-root parent") from error
        if (info.st_uid, info.st_gid) != (account.pw_uid, account.pw_gid):
          raise ValueError("Untrusted Prometheus parent")
      directory = os.open(path.parent.name, flags, dir_fd=parent_fd)
      try:
        info = os.fstat(directory)
        if info.st_uid != 0 or info.st_gid != 0 or info.st_mode & 0o022:
          raise ValueError("Untrusted textfile directory")

        def attached():
          current = os.stat(path.parent.name, dir_fd=parent_fd, follow_symlinks=False)
          if not stat.S_ISDIR(current.st_mode) or (current.st_dev, current.st_ino) != (info.st_dev, info.st_ino):
            raise ValueError("Textfile directory changed")

        attached()
        yield directory, attached
        attached()
      finally:
        os.close(directory)
    finally:
      os.close(parent_fd)
  finally:
    os.close(base_fd)


def output_present(path, directory):
  try:
    info = os.stat(path.name, dir_fd=directory, follow_symlinks=False)
  except FileNotFoundError:
    return False
  if (not stat.S_ISREG(info.st_mode) or info.st_uid != 0 or info.st_gid != 0
      or info.st_nlink != 1 or stat.S_IMODE(info.st_mode) != 0o644):
    raise ValueError("Untrusted monitoring output")
  return True


def publish(path, metrics, prefix="pfc_backup"):
  with output_directory(path) as (directory, attached):
    output_present(path, directory)
    name = "." + prefix + "." + secrets.token_hex(16)
    fd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=directory)
    try:
      with os.fdopen(fd, "w") as stream:
        for metric, value in sorted(metrics.items()):
          stream.write(f"# HELP {prefix}_{metric} {METRIC_HELP[metric]}\n")
          stream.write(f"# TYPE {prefix}_{metric} gauge\n{prefix}_{metric}{LABELS} {value}\n")
        stream.flush()
        os.fchmod(stream.fileno(), 0o644)
        os.fsync(stream.fileno())
      attached()
      os.replace(name, path.name, src_dir_fd=directory, dst_dir_fd=directory)
      os.fsync(directory)
    finally:
      try:
        os.unlink(name, dir_fd=directory)
      except FileNotFoundError:
        pass


def main():
  if os.geteuid() != 0:
    raise SystemExit("Run as root")
  parser = argparse.ArgumentParser(allow_abbrev=False)
  parser.add_argument("--offsite", action="store_true")
  args = parser.parse_args()
  service = "pfc-offsite-backup.service" if args.offsite else SERVICE
  timer_unit = "pfc-offsite-backup.timer" if args.offsite else TIMER
  status_path = Path("/srv/pfc/production/offsite/backup-status.json") if args.offsite else STATUS
  output = OUTPUT.with_name("pfc_offsite_backup.prom") if args.offsite else OUTPUT
  prefix = "pfc_offsite_backup" if args.offsite else "pfc_backup"
  before = safe_read(show, service, SERVICE_PROPERTIES)
  status = safe_read(read_status, status_path, int(time.time()), args.offsite)
  after = safe_read(show, service, SERVICE_PROPERTIES)
  timer = safe_read(show, timer_unit, TIMER_PROPERTIES)
  publish(output, classify(status, before, after, timer, int(time.time())), prefix)


if __name__ == "__main__":
  main()
