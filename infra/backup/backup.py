#!/usr/bin/python3 -I
"""Trusted dispatcher for the pinned, unprivileged DB toolkit."""
import argparse
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import time

sys.path.insert(0, "/usr/local/libexec/pfc")
import commands
import release as engine

require = engine.require


def pinned(db, port):
  root, _ = commands.paths(db)
  record = json.loads(commands.managed_config(root / "backup-toolkit.json"))
  require(set(record) == {"artifact", "port"} and record["port"] == port,
          "Pinned backup port differs")
  meta = record["artifact"]
  require(set(meta) == {"kind", "release", "revision", "sha256"} and meta["kind"] == "db-toolkit"
          and engine.DIGEST.fullmatch(meta["sha256"]), "Invalid backup toolkit pin")
  engine.identity("db-toolkit", meta["release"], meta["revision"])
  payload = root / "releases" / meta["release"]
  engine.protected_dir(payload)
  identity = payload / ".pfc-install.json"
  require(engine.regular(identity) and identity.stat().st_uid == 0
          and identity.stat().st_mode & 0o222 == 0
          and json.loads(identity.read_text()) == meta, "Pinned toolkit identity differs")
  return meta, payload


def configure(db, port, release):
  with commands.delivery("db-toolkit", release) as (meta, archive):
    print(json.dumps(meta), flush=True)
    commands.approve("Use this exact toolkit for backups?", db)
    payload = commands.toolkit(db, meta, archive)
    # Verify support before pinning; only DB-free inspection of the private backup storage.
    commands.db_cli(db, port, meta, payload, "regular-list")
  return meta, payload


def scheduled_run(db, port):
  root, _ = commands.paths(db)
  status_path = root / "backup-status.json"
  previous = json.loads(commands.managed_config(status_path)) if status_path.exists() else {}
  status = {"lastRunTimestamp": int(time.time()), "lastRunSuccess": False,
            "lastSuccessTimestamp": previous.get("lastSuccessTimestamp")}
  # Mark failure first so a killed process cannot report an old successful run as current.
  commands.private_write(status_path, json.dumps(status), replace=True)
  meta, payload = pinned(db, port)
  commands.db_cli(db, port, meta, payload, "regular-backup", "--confirm=" + db)
  commands.db_cli(db, port, meta, payload, "retention-apply", "--confirm=" + db)
  status.update(lastRunSuccess=True, lastSuccessTimestamp=int(time.time()))
  commands.private_write(status_path, json.dumps(status), replace=True)


def main():
  os.umask(0o077)
  restore = Path(sys.argv[0]).name == "pfc-db-restore"
  parser = argparse.ArgumentParser(allow_abbrev=False)
  parser.add_argument("--db", required=True, choices=commands.DBS)
  parser.add_argument("--port", type=int, default=5432)
  if restore:
    parser.add_argument("--file", required=True)
  else:
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--list", action="store_true")
    mode.add_argument("--retention-check", action="store_true")
    mode.add_argument("--scheduled", action="store_true")
    parser.add_argument("--release")
  args = parser.parse_args()
  require(os.geteuid() == 0, "Run using sudo")
  engine.verify_host(socket.gethostname())
  require(1 <= args.port <= 65535, "Invalid PostgreSQL port")
  db, port = args.db, args.port
  if not restore:
    require(not args.scheduled or (db == "pfc_prod" and not args.release),
            "Scheduled mode is pinned production only")
    require(not args.release or not (args.list or args.retention_check),
            "A new pin requires a manual backup")
  with commands.lock(db):
    root, _ = commands.paths(db)
    require(not os.path.lexists(root.parent / "infra/backup/pending.json"),
            "Interrupted backup infrastructure operation")
    if restore:
      require(engine.Deployment(commands.DBS[db], "web").service_state()["ActiveState"] == "inactive",
              "Stop the application before restore")
      meta, payload = pinned(db, port)
      print(json.dumps({"database": db, "archive": args.file}), flush=True)
      commands.approve("Restore this archive into the empty database?", db)
      commands.db_cli(db, port, meta, payload, "regular-restore",
                      "--file=" + args.file, "--confirm=" + db)
      return
    if args.scheduled:
      scheduled_run(db, port)
      return
    new_pin = args.release or (not os.path.lexists(root / "backup-toolkit.json")
                               and not (args.list or args.retention_check))
    if new_pin:
      meta, payload = configure(db, port, args.release)
    else:
      meta, payload = pinned(db, port)
    if args.list or args.retention_check:
      commands.db_cli(db, port, meta, payload, "regular-list" if args.list else "retention-plan")
    else:
      commands.db_cli(db, port, meta, payload, "regular-backup", "--confirm=" + db)
      if new_pin:
        commands.private_write(root / "backup-toolkit.json",
                               json.dumps({"artifact": meta, "port": port}), replace=True)


if __name__ == "__main__":
  try:
    main()
  except (engine.Refusal, OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError,
          EOFError, KeyboardInterrupt) as error:
    print("PFC backup: " + (str(error) if isinstance(error, engine.Refusal) else
                            "Operation failed; inspect safe output and status."), file=sys.stderr)
    sys.exit(1)
