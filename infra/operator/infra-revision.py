#!/usr/bin/python3 -I
"""Trusted allowlisted infra revision installer. Never run scripts from a delivery."""
import argparse
import ast
import contextlib
import fcntl
import gzip
import hashlib
import io
import json
import os
import platform
import pwd
import re
from pathlib import Path, PurePosixPath
import socket
import stat
import subprocess
import sys
import tarfile
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
import commands
import release as engine

MAX_ARCHIVE = 4 * 1024 * 1024
MAX_EXPANDED = 8 * 1024 * 1024
LIB = Path("/usr/local/libexec/pfc")
MAPPINGS = [
  (".nvmrc", "bootstrap", None, "0644"),
  ("infra/bootstrap.sh", "bootstrap", None, "0644"),
  ("infra/operator/install.sh", "bootstrap", None, "0644"),
  ("infra/operator/infra-revision.py", "bootstrap", None, "0644"),
  ("infra/operator/commands.py", "operator", str(LIB / "commands.py"), "0755"),
  ("infra/deploy/release.py", "operator", str(LIB / "release.py"), "0644"),
  ("infra/database/provision.sh", "operator", str(LIB / "provision.sh"), "0644"),
  ("infra/database/drop.sh", "operator", str(LIB / "drop.sh"), "0644"),
]
for env in ("staging", "production"):
  MAPPINGS.extend([
    (f"infra/systemd/pfc-web-{env}.service", env, f"/etc/systemd/system/pfc-web-{env}.service", "0644"),
    ("infra/systemd/web-preflight.mjs", env, str(LIB / env / "web-preflight.mjs"), "0644"),
  ])
LEGACY_MAPPINGS = tuple(MAPPINGS)
NGINX_SOURCE = "infra/nginx/pfc-production.conf"
NGINX_TARGET = "/etc/nginx/sites-enabled/pfc-production.conf"
NGINX_HOSTS = ("pfc.viking-r.pp.ua", "pfc-staging.viking-r.pp.ua")
NGINX = "/usr/sbin/nginx"
MAPPINGS.extend([
  (NGINX_SOURCE, "nginx", NGINX_TARGET, "0644"),
  ("infra/nginx/verify-proxy.py", "bootstrap", None, "0644"),
])
NGINX_MAPPINGS = tuple(MAPPINGS)
BACKUP_SOURCE = "infra/backup/backup.py"
MAPPINGS.extend([
  (BACKUP_SOURCE, "backup", "/usr/local/sbin/pfc-db-backup", "0755"),
  (BACKUP_SOURCE, "backup", "/usr/local/sbin/pfc-db-restore", "0755"),
  ("infra/systemd/pfc-db-backup.service", "backup", "/etc/systemd/system/pfc-db-backup.service", "0644"),
  ("infra/systemd/pfc-db-backup.timer", "backup", "/etc/systemd/system/pfc-db-backup.timer", "0644"),
])
BACKUP_MAPPINGS = tuple(MAPPINGS)
PROMETHEUS_SCRAPE = "infra/prometheus/scrape/pfc.yml"
PROMETHEUS_RULE = "infra/prometheus/rules/57-pfc-web.yml"
PROMETHEUS_SCRAPE_TARGET = "/etc/prometheus/scrape.d/pfc.yml"
PROMETHEUS_RULE_TARGET = "/etc/prometheus/rules/57-pfc-web.yml"
MAPPINGS.extend([
  (PROMETHEUS_SCRAPE, "prometheus", PROMETHEUS_SCRAPE_TARGET, "0644"),
  (PROMETHEUS_RULE, "prometheus", PROMETHEUS_RULE_TARGET, "0644"),
  ("infra/prometheus/tests/pfc-web.test.yml", "bootstrap", None, "0644"),
])
PROMETHEUS_MAPPINGS = tuple(MAPPINGS)
MONITOR_SOURCE = "infra/backup-monitoring/collect.py"
MONITOR_RULE = "infra/prometheus/rules/58-pfc-backup.yml"
MONITOR_RULE_TARGET = "/etc/prometheus/rules/58-pfc-backup.yml"
MONITOR_UNITS = ("pfc-backup-monitoring.service", "pfc-backup-monitoring.timer")
MONITOR_OUTPUT = Path("/var/lib/prometheus/node-exporter/pfc_backup.prom")
MAPPINGS.extend([
  (MONITOR_SOURCE, "backup-monitoring", str(LIB / "backup-monitoring.py"), "0644"),
  *((f"infra/systemd/{unit}", "backup-monitoring", f"/etc/systemd/system/{unit}", "0644")
    for unit in MONITOR_UNITS),
  (MONITOR_RULE, "backup-monitoring", MONITOR_RULE_TARGET, "0644"),
  ("infra/prometheus/tests/pfc-backup.test.yml", "bootstrap", None, "0644"),
])
MONITOR_MAPPINGS = tuple(MAPPINGS)
OFFSITE_SOURCE = "infra/offsite-backup/offsite.py"
OFFSITE_RULE = "infra/prometheus/rules/59-pfc-offsite-backup.yml"
OFFSITE_RULE_TARGET = "/etc/prometheus/rules/59-pfc-offsite-backup.yml"
OFFSITE_TEST = "infra/prometheus/tests/pfc-offsite-backup.test.yml"
OFFSITE_UNITS = ("pfc-offsite-backup.service", "pfc-offsite-backup.timer",
                 "pfc-offsite-monitoring.service", "pfc-offsite-monitoring.timer")
OFFSITE_OUTPUT = Path("/var/lib/prometheus/node-exporter/pfc_offsite_backup.prom")
OFFSITE_STATE = Path("/srv/pfc/production/offsite")
MAPPINGS.extend([
  (OFFSITE_SOURCE, "offsite-backup", str(LIB / "offsite-backup.py"), "0644"),
  (MONITOR_SOURCE, "offsite-backup", str(LIB / "offsite-monitoring.py"), "0644"),
  *((f"infra/systemd/{unit}", "offsite-backup", f"/etc/systemd/system/{unit}", "0644")
    for unit in OFFSITE_UNITS),
  (OFFSITE_RULE, "offsite-backup", OFFSITE_RULE_TARGET, "0644"),
  (OFFSITE_TEST, "bootstrap", None, "0644"),
])
OFFSITE_SOURCES = {source for source, _, _, _ in MAPPINGS[len(MONITOR_MAPPINGS):]} - {MONITOR_SOURCE}
SOURCES = {source for source, _, _, _ in MAPPINGS}
DIRS = {str(parent) for source in SOURCES for parent in PurePosixPath(source).parents} - {"."}
require = engine.require


def sha(data):
  return hashlib.sha256(data).hexdigest()


def parse_bundle(data, expected):
  require(len(data) <= MAX_ARCHIVE and sha(data) == expected["sha256"], "Infra archive checksum mismatch")
  engine.identity("infra", expected["release"], expected["revision"])
  with gzip.GzipFile(fileobj=io.BytesIO(data)) as zipped:
    expanded = zipped.read(MAX_EXPANDED + 1)
  require(len(expanded) <= MAX_EXPANDED, "Infra archive exceeds expanded limit")
  entries = {}
  dirs = set()
  with tarfile.open(fileobj=io.BytesIO(expanded), mode="r:") as tar:
    for member in tar:
      name = member.name
      if member.isdir():
        require(name in DIRS and name not in dirs, "Unexpected archive directory")
        dirs.add(name)
        continue
      require(member.isfile() and not member.issparse()
              and name in SOURCES | {"infra-manifest.json"} and name not in entries
              and 0 < member.size <= 1024 * 1024, "Unexpected infra archive entry")
      with tar.extractfile(member) as stream:
        entries[name] = stream.read()
  # Stored pre-Nginx bundles must remain readable for existing scopes.
  monitor_sources = {source for source, scope, _, _ in MAPPINGS if scope == "backup-monitoring" or source == "infra/prometheus/tests/pfc-backup.test.yml"}
  mappings = (MAPPINGS if OFFSITE_SOURCES.intersection(entries) else
              MONITOR_MAPPINGS if monitor_sources.intersection(entries) else
              PROMETHEUS_MAPPINGS if PROMETHEUS_SCRAPE in entries or PROMETHEUS_RULE in entries else
              BACKUP_MAPPINGS if BACKUP_SOURCE in entries else
              NGINX_MAPPINGS if NGINX_SOURCE in entries else LEGACY_MAPPINGS)
  sources = {source for source, _, _, _ in mappings}
  require(set(entries) == sources | {"infra-manifest.json"}, "Missing infra sources")
  manifest = json.loads(entries.pop("infra-manifest.json"))
  expected_manifest = {
    "kind": "infra", "revision": expected["revision"], "release": expected["release"],
    "files": [{"source": source, "scope": scope, "target": target,
               "mode": mode, "sha256": sha(entries[source])}
              for source, scope, target, mode in mappings],
  }
  require(manifest == expected_manifest, "Infra manifest, target mapping or checksum differs")
  return entries


def read_protected(path, mode):
  engine.protected_dir(path.parent)
  info = path.lstat()
  require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and info.st_uid == 0
          and info.st_gid == 0 and stat.S_IMODE(info.st_mode) == mode,
          "Unsafe or drifted file: " + str(path))
  return path.read_bytes()


def write_atomic(path, data, mode):
  engine.protected_dir(path.parent)
  with tempfile.NamedTemporaryFile(prefix=".infra-", dir=path.parent, delete=False) as stream:
    tmp = Path(stream.name)
    try:
      stream.write(data)
      os.fchmod(stream.fileno(), mode)
      os.fchown(stream.fileno(), 0, 0)
      stream.flush()
      os.fsync(stream.fileno())
      os.replace(tmp, path)
      engine.sync_directory(path.parent)
    finally:
      tmp.unlink(missing_ok=True)


def read_json(path):
  return json.loads(read_protected(path, 0o600))


def json_bytes(value):
  return (json.dumps(value, sort_keys=True) + "\n").encode()


def validate_sources(entries, scope):
  # Syntax checks do not execute any delivered code. The exact archive digest
  # supplied by the reviewing operator is essential for privileged updates.
  with tempfile.TemporaryDirectory(prefix="pfc-infra-check-") as directory:
    root = Path(directory)
    os.chmod(root, 0o700)
    for source, target_scope, _, _ in MAPPINGS:
      if target_scope != scope:
        continue
      data = entries[source]
      file = root / Path(source).name
      file.write_bytes(data)
      if source.endswith(".py"):
        ast.parse(data, filename=source)
      elif source.endswith(".sh"):
        engine.command("/bin/bash", "-n", str(file))
      elif source.endswith(".mjs"):
        engine.command("/usr/bin/node", "--check", str(file))
      elif source.endswith(".service"):
        # Validate syntax and the contract identity before any installed file changes.
        text = data.decode()
        for line in (
          f"User=pfc-web-{scope}", f"Group=pfc-web-{scope}",
          f"WorkingDirectory=/srv/pfc/{scope}/apps/web/current",
          f"EnvironmentFile=/srv/pfc/{scope}/shared/config/web.env",
          f"ExecStartPre=/usr/bin/node /usr/local/libexec/pfc/{scope}/web-preflight.mjs {scope}",
          "ExecStart=/usr/bin/node apps/web/server.js",
        ):
          require(text.splitlines().count(line) == 1, "Unit identity differs")
        engine.command("/usr/bin/systemd-analyze", "verify", str(file))


class Revisions:
  def __init__(self, scope, root, validate=validate_sources, system=None, write=write_atomic):
    self.scope = scope
    self.root = Path(root)
    self.revisions = self.root / "revisions"
    self.current = self.root / "current.json"
    self.pending = self.root / "pending.json"
    self.targets = [(source, Path(target), int(mode, 8))
                    for source, target_scope, target, mode in MAPPINGS if target_scope == scope]
    self.validate = validate
    self.system = system or self.service_state
    self.write = write
    engine.protected_dir(self.root)
    engine.protected_dir(self.revisions)

  def revision_id(self, revision):
    require(isinstance(revision, str) and engine.REVISION.fullmatch(revision), "Invalid infra revision")
    return revision

  def active(self):
    if not os.path.lexists(self.current):
      return None
    value = read_json(self.current)
    require(isinstance(value, dict) and set(value) == {"revision"}, "Invalid current record")
    return self.revision_id(value["revision"])

  def stored(self, revision):
    folder = self.revisions / self.revision_id(revision)
    engine.protected_dir(folder)
    meta = read_json(folder / "identity.json")
    require(set(meta) == {"kind", "release", "revision", "sha256"} and meta["kind"] == "infra"
            and meta["revision"] == revision and engine.DIGEST.fullmatch(meta["sha256"]),
            "Invalid stored infra identity")
    return meta, parse_bundle(read_protected(folder / "infra.tar.gz", 0o444), meta)

  def save(self, meta, data):
    target = self.revisions / meta["revision"]
    if os.path.lexists(target):
      old, _ = self.stored(meta["revision"])
      require(old == meta, "Stored infra revision has a different archive identity")
      return
    with tempfile.TemporaryDirectory(prefix=".infra-", dir=self.revisions) as temp:
      folder = Path(temp) / "revision"
      folder.mkdir(mode=0o700)
      write_atomic(folder / "infra.tar.gz", data, 0o444)
      write_atomic(folder / "identity.json", json_bytes(meta), 0o600)
      folder.rename(target)
      target.chmod(0o555)
      engine.sync_directory(self.revisions)

  def service_state(self):
    if self.scope == "operator":
      return None
    deployment = engine.Deployment(self.scope, "web")
    output = engine.command("/usr/bin/systemctl", "show", deployment.service, "-p",
                            "LoadState,ActiveState,MainPID,User,Group,WorkingDirectory,FragmentPath,NeedDaemonReload,DropInPaths")
    state = dict(line.split("=", 1) for line in output.splitlines())
    require(state.get("LoadState") == "loaded" and state.get("User") == deployment.account
            and state.get("Group") == deployment.account
            and state.get("WorkingDirectory") == str(deployment.current)
            and state.get("FragmentPath") == "/etc/systemd/system/" + deployment.service
            and state.get("DropInPaths") == ""
            and state.get("NeedDaemonReload") in ("yes", "no"), "Unexpected systemd service contract")
    return state

  def inspect(self, entries):
    results = []
    for source, target, mode in self.targets:
      try:
        matches = read_protected(target, mode) == entries[source]
      except (OSError, engine.Refusal):
        matches = False
      results.append({"target": str(target), "matches": matches})
    return results

  def status(self):
    revision = self.active()
    service_error = False
    try:
      state = self.system()
    except (engine.Refusal, OSError, subprocess.SubprocessError):
      state = None
      service_error = True
    installed = self.inspect(self.stored(revision)[1]) if revision else None
    return {"scope": self.scope, "revision": revision, "installed": installed,
            "drift": service_error or (any(not item["matches"] for item in installed) if installed else False),
            "serviceContractValid": not service_error,
            "pending": read_json(self.pending) if os.path.lexists(self.pending) else None,
            "service": state, "daemonReloadRequired": state is not None and state["NeedDaemonReload"] == "yes",
            "restartReviewRequired": state is not None and state["ActiveState"] == "active"}

  def require_clean(self, entries):
    require(all(item["matches"] for item in self.inspect(entries)), "Installed infra drift; no changes made")

  def plan(self, meta, entries):
    require(not os.path.lexists(self.pending), "Interrupted infra install; use recover")
    current = self.active()
    previous = self.stored(current)[1] if current else entries
    self.require_clean(previous)
    self.validate(entries, self.scope)
    state = self.system()
    changed = [str(target) for source, target, _ in self.targets if previous[source] != entries[source]]
    return {"scope": self.scope, "before": current, "revision": meta["revision"],
            "sha256": meta["sha256"], "changed": changed, "adoption": current is None,
            "daemonReloadRequired": state is not None and (
              state["NeedDaemonReload"] == "yes" or any(path.endswith(".service") for path in changed)),
            "restartReviewRequired": state is not None and (
              state["ActiveState"] == "active" and bool(changed)), "service": state}

  def install(self, meta, data, entries, check):
    plan = self.plan(meta, entries)
    if check:
      return plan
    self.save(meta, data)
    self.switch(meta, entries, plan)
    return {**plan, "status": "installed"}

  def switch(self, meta, entries, plan):
    previous = plan["before"]
    target_revision = meta["revision"]
    if previous == target_revision:
      return
    if not previous or not plan["changed"]:
      # First adoption is exact-byte only; nothing to replace or undo.
      self.write(self.current, json_bytes({"revision": target_revision}), 0o600)
      return
    self.write(self.pending, json_bytes({"previous": previous, "target": target_revision}), 0o600)
    try:
      for source, target, mode in self.targets:
        if str(target) in plan["changed"]:
          self.write(target, entries[source], mode)
      self.require_clean(entries)
      self.write(self.current, json_bytes({"revision": target_revision}), 0o600)
      self.pending.unlink()
      engine.sync_directory(self.root)
    except BaseException:
      if os.path.lexists(self.pending):
        self.recover()
      raise

  def rollback(self, revision, check):
    require(self.active() is not None, "No active infra revision")
    meta, entries = self.stored(revision)
    plan = self.plan(meta, entries)
    if not check:
      self.switch(meta, entries, plan)
    return {**plan, "status": "planned" if check else "rolled-back"}

  def recover(self):
    record = read_json(self.pending)
    require(set(record) == {"previous", "target"}, "Invalid pending record")
    previous, target = record["previous"], record["target"]
    require(self.active() in (previous, target), "Unexpected active revision")
    _, before = self.stored(previous)
    _, after = self.stored(target)
    # Never overwrite an unrelated manual change during recovery.
    for source, path, mode in self.targets:
      require(read_protected(path, mode) in (before[source], after[source]), "Unexpected recovery drift")
    self.validate(before, self.scope)
    for source, path, mode in self.targets:
      if read_protected(path, mode) != before[source]:
        self.write(path, before[source], mode)
    self.require_clean(before)
    self.write(self.current, json_bytes({"revision": previous}), 0o600)
    self.pending.unlink()
    engine.sync_directory(self.root)
    return {"scope": self.scope, "revision": previous, "status": "recovered",
            "reloadRestartReviewRequired": self.scope != "operator"}


def nginx_dump():
  result = subprocess.run([NGINX, "-T"], capture_output=True, text=True, timeout=45, check=False)
  require(result.returncode == 0, "Shared nginx configuration test failed")
  require(not any("conflicting server name" in line and any(host in line for host in NGINX_HOSTS)
                  for line in result.stderr.splitlines()), "Conflicting PFC nginx hostname")
  return result.stdout


def nginx_names(dump):
  return [name for names in re.findall(r"(?m)^\s*server_name\s+([^;]+);", dump)
          for name in names.split()]


def nginx_host_counts(dump):
  # Only exact names are counted; nginx itself checks conflicting listeners.
  names = nginx_names(dump)
  return tuple(names.count(host) for host in NGINX_HOSTS)


def require_nginx_hosts(entries):
  require(NGINX_SOURCE in entries, "Revision predates Nginx support")
  names = nginx_names(entries[NGINX_SOURCE].decode())
  require(sorted(names) == sorted(NGINX_HOSTS * 2),
          "Nginx revision does not match approved PFC subdomains")


def validate_nginx_candidate(entries, _scope):
  require_nginx_hosts(entries)
  with tempfile.TemporaryDirectory(prefix="pfc-nginx-check-") as directory:
    root = Path(directory)
    # Validate the candidate with the actual installed TLS material, but route
    # isolated syntax-check logs to temporary files (no real log file creation).
    file = root / "site.conf"
    candidate = entries[NGINX_SOURCE].decode()
    for env in ("production", "staging"):
      for suffix in ("access", "error"):
        candidate = candidate.replace(f"/var/log/nginx/pfc-{env}.{suffix}.log",
                                      str(root / f"{env}-{suffix}.log"))
    file.write_text(candidate)
    config = root / "nginx.conf"
    config.write_text(f"pid {root}/nginx.pid;\nerror_log stderr;\nevents {{}}\n"
                      f"http {{ access_log off; client_body_temp_path {root}/body; "
                      f"proxy_temp_path {root}/proxy; fastcgi_temp_path {root}/fastcgi; "
                      f"uwsgi_temp_path {root}/uwsgi; scgi_temp_path {root}/scgi; include {file}; }}\n")
    engine.command(NGINX, "-t", "-e", "stderr", "-p", str(root), "-c", str(config))


class NginxRevisions(Revisions):
  """Atomic project vhost pair; no Nginx service reload or global file mutation."""
  def __init__(self, root, validate=validate_nginx_candidate, dump=nginx_dump, write=write_atomic):
    super().__init__("nginx", root, validate=validate, system=lambda: None, write=write)
    self.dump = dump

  def check_shared(self, installed):
    _, path, _ = self.targets[0]
    engine.protected_dir(path.parent)
    dump = self.dump()
    loaded = f"# configuration file {path}:" in dump
    require(loaded == installed, "Unexpected PFC nginx include state")
    require(nginx_host_counts(dump) == ((2, 2) if installed else (0, 0)),
            "Unexpected PFC nginx hostname or duplicate vhost")

  def status(self):
    result = super().status()
    _, target, _ = self.targets[0]
    if result["revision"] is None and os.path.lexists(target):
      result["drift"] = True
    result["nginxConfigValid"] = False
    try:
      self.check_shared(result["revision"] is not None)
      result["nginxConfigValid"] = True
    except (engine.Refusal, OSError, subprocess.SubprocessError):
      result["drift"] = True
    # Disk validation cannot prove which configuration workers are running.
    result["nginxReloadRequired"] = None
    return result

  def plan(self, meta, entries):
    require_nginx_hosts(entries)
    require(not os.path.lexists(self.pending), "Interrupted infra install; use recover")
    _, target, _ = self.targets[0]
    current = self.active()
    if current:
      self.check_shared(True)
      plan = super().plan(meta, entries)
    else:
      require(not os.path.lexists(target), "Existing unmanaged nginx vhost; refuse adoption")
      self.check_shared(False)
      self.validate(entries, self.scope)
      plan = {"scope": self.scope, "before": None, "revision": meta["revision"],
              "sha256": meta["sha256"], "changed": [str(target)], "adoption": False,
              "daemonReloadRequired": False, "restartReviewRequired": False, "service": None}
    return {**plan, "nginxReloadRequired": bool(plan["changed"])}

  def switch(self, meta, entries, plan):
    previous, revision = plan["before"], meta["revision"]
    if previous == revision:
      return
    if not plan["changed"]:
      self.write(self.current, json_bytes({"revision": revision}), 0o600)
      return
    source, target, mode = self.targets[0]
    self.write(self.pending, json_bytes({"previous": previous, "target": revision}), 0o600)
    try:
      if previous is None:
        require(not os.path.lexists(target), "Existing unmanaged nginx vhost")
      else:
        self.require_clean(self.stored(previous)[1])
      self.write(target, entries[source], mode)
      self.require_clean(entries)
      # Verify actual combined Shared config, including TLS and site inclusion,
      # before committing the on-disk revision. Running workers stay unchanged.
      self.check_shared(True)
      self.write(self.current, json_bytes({"revision": revision}), 0o600)
      self.pending.unlink()
      engine.sync_directory(self.root)
    except BaseException:
      if os.path.lexists(self.pending):
        self.recover()
      raise

  def disable(self, check):
    require(not os.path.lexists(self.pending), "Interrupted infra install; use recover")
    previous = self.active()
    require(previous is not None, "No active nginx revision")
    _, target, _ = self.targets[0]
    self.require_clean(self.stored(previous)[1])
    self.check_shared(True)
    result = {"scope": self.scope, "before": previous, "revision": None,
              "changed": [str(target)], "nginxReloadRequired": True,
              "status": "planned" if check else "disabled"}
    if check:
      return result
    self.write(self.pending, json_bytes({"previous": previous, "target": None}), 0o600)
    try:
      target.unlink()
      engine.sync_directory(target.parent)
      self.check_shared(False)
      self.current.unlink()
      self.pending.unlink()
      engine.sync_directory(self.root)
    except BaseException:
      if os.path.lexists(self.pending):
        self.recover()
      raise
    return result

  def recover(self):
    record = read_json(self.pending)
    require(set(record) == {"previous", "target"}, "Invalid pending record")
    previous, revision = record["previous"], record["target"]
    require(self.active() in (previous, revision), "Unexpected active revision")
    source, target, mode = self.targets[0]
    require(previous is not None or revision is not None, "Invalid pending nginx operation")
    after = self.stored(revision)[1] if revision else None
    before = self.stored(previous)[1] if previous else None
    if os.path.lexists(target):
      actual = read_protected(target, mode)
      require((after is not None and actual == after[source])
              or (before is not None and actual == before[source]),
              "Unexpected recovery drift")
    else:
      require(previous is None or revision is None, "Missing managed nginx vhost")
    if before is None:
      if os.path.lexists(target):
        target.unlink()
        engine.sync_directory(target.parent)
      self.check_shared(False)
      self.current.unlink(missing_ok=True)
    else:
      self.validate(before, self.scope)
      self.write(target, before[source], mode)
      self.require_clean(before)
      self.check_shared(True)
      self.write(self.current, json_bytes({"revision": previous}), 0o600)
    self.pending.unlink()
    engine.sync_directory(self.root)
    return {"scope": self.scope, "revision": previous, "status": "recovered",
            "nginxReloadRequired": True}

def validate_backup_candidate(entries, _scope):
  require(BACKUP_SOURCE in entries, "Revision predates backup support")
  ast.parse(entries[BACKUP_SOURCE])
  with tempfile.TemporaryDirectory(prefix="pfc-backup-check-") as directory:
    root = Path(directory)
    service = root / "pfc-db-backup.service"
    timer = root / "pfc-db-backup.timer"
    service.write_bytes(entries["infra/systemd/pfc-db-backup.service"])
    timer.write_bytes(entries["infra/systemd/pfc-db-backup.timer"])
    for file, lines in [
      (service, ("User=root", "Group=root", "Type=oneshot",
                 "ExecStart=/usr/bin/python3 -I /usr/local/sbin/pfc-db-backup --db=pfc_prod --scheduled")),
      (timer, ("OnCalendar=*-*-* 03:15:00 Europe/Kyiv", "Persistent=true", "Unit=pfc-db-backup.service")),
    ]:
      require(all(file.read_text().splitlines().count(line) == 1 for line in lines),
              "Unexpected backup unit contract")
    engine.command("/usr/bin/systemd-analyze", "verify", str(service), str(timer))


def backup_unit_state():
  state = {}
  for unit in ("pfc-db-backup.service", "pfc-db-backup.timer"):
    result = subprocess.run(["/usr/bin/systemctl", "show", unit, "-p",
                             "LoadState,ActiveState,UnitFileState,NeedDaemonReload,DropInPaths,FragmentPath"],
                            capture_output=True, text=True, timeout=15, check=False)
    values = dict(line.split("=", 1) for line in result.stdout.splitlines() if "=" in line)
    require(values.get("LoadState") in ("loaded", "not-found")
            and values.get("ActiveState") in ("active", "inactive", "failed", "activating", "deactivating")
            and not values.get("DropInPaths")
            and values.get("FragmentPath") in ("", "/etc/systemd/system/" + unit),
            "Unexpected backup systemd contract")
    state[unit] = values
  return state


class BackupRevisions(Revisions):
  """Independent backup units and dispatcher; never enable or start a timer."""
  def __init__(self, root, validate=validate_backup_candidate, units=backup_unit_state, write=write_atomic):
    super().__init__("backup", root, validate=validate, system=lambda: None, write=write)
    self.units = units

  def idle(self):
    state = self.units()
    require(all(unit["ActiveState"] in ("inactive", "failed") for unit in state.values()),
            "Stop backup timer and wait for service to finish before changing infrastructure")
    return state

  def status(self):
    result = super().status()
    if result["revision"] is None and any(os.path.lexists(path) for _, path, _ in self.targets):
      result["drift"] = True
    try:
      state = self.units()
      result["units"] = state
      result["daemonReloadRequired"] = any(unit.get("NeedDaemonReload") == "yes" for unit in state.values())
    except (engine.Refusal, OSError, subprocess.SubprocessError):
      result["drift"] = True
      result["units"] = None
    return result

  def plan(self, meta, entries):
    require(BACKUP_SOURCE in entries, "Revision predates backup support")
    require(not os.path.lexists(self.pending), "Interrupted backup installation; use recover")
    self.validate(entries, self.scope)
    previous = self.active()
    if previous:
      before = self.stored(previous)[1]
      self.require_clean(before)
      changed = [str(path) for source, path, _ in self.targets if before[source] != entries[source]]
    else:
      require(not any(os.path.lexists(path) for _, path, _ in self.targets), "Unmanaged backup infrastructure")
      changed = [str(path) for _, path, _ in self.targets]
    state = self.idle() if changed else self.units()
    return {"scope": self.scope, "before": previous, "revision": meta["revision"],
            "sha256": meta["sha256"], "changed": changed, "adoption": False, "units": state,
            "daemonReloadRequired": bool(changed) or any(unit.get("NeedDaemonReload") == "yes" for unit in state.values()),
            "restartReviewRequired": False}

  def switch(self, meta, entries, plan):
    previous, revision = plan["before"], meta["revision"]
    if previous == revision:
      return
    if not plan["changed"]:
      self.write(self.current, json_bytes({"revision": revision}), 0o600)
      return
    self.idle()
    self.write(self.pending, json_bytes({"previous": previous, "target": revision}), 0o600)
    try:
      if previous:
        self.require_clean(self.stored(previous)[1])
      else:
        require(not any(os.path.lexists(path) for _, path, _ in self.targets), "Unmanaged backup infrastructure")
      for source, path, mode in self.targets:
        if str(path) in plan["changed"]:
          self.write(path, entries[source], mode)
      self.require_clean(entries)
      self.write(self.current, json_bytes({"revision": revision}), 0o600)
      self.pending.unlink()
      engine.sync_directory(self.root)
    except BaseException:
      if os.path.lexists(self.pending):
        self.recover()
      raise

  def recover(self):
    self.idle()
    record = read_json(self.pending)
    require(set(record) == {"previous", "target"}, "Invalid pending record")
    previous, revision = record["previous"], record["target"]
    require(self.active() in (previous, revision), "Unexpected active revision")
    after = self.stored(revision)[1]
    before = self.stored(previous)[1] if previous else None
    for source, path, mode in self.targets:
      if os.path.lexists(path):
        actual = read_protected(path, mode)
        require(actual == after[source] or (before is not None and actual == before[source]),
                "Unexpected backup recovery drift")
      else:
        require(before is None, "Missing managed backup file")
    if before:
      self.validate(before, self.scope)
      for source, path, mode in self.targets:
        self.write(path, before[source], mode)
      self.require_clean(before)
      self.write(self.current, json_bytes({"revision": previous}), 0o600)
    else:
      for _, path, _ in self.targets:
        if os.path.lexists(path):
          path.unlink()
          engine.sync_directory(path.parent)
      self.current.unlink(missing_ok=True)
    self.pending.unlink()
    engine.sync_directory(self.root)
    return {"scope": self.scope, "revision": previous, "status": "recovered", "daemonReloadRequired": True}


PROMETHEUS_CONFIG = Path("/etc/prometheus/prometheus.yml")
PROMTOOL = "/usr/bin/promtool"


def validate_prometheus_candidate(entries, scope):
  """Validate the complete prospective configuration without touching live files."""
  engine.protected_dir(PROMETHEUS_CONFIG.parent)
  info = PROMETHEUS_CONFIG.lstat()
  require(stat.S_ISREG(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o022,
          "Untrusted shared Prometheus configuration")
  config = PROMETHEUS_CONFIG.read_text()
  with tempfile.TemporaryDirectory(prefix="pfc-prometheus-check-") as directory:
    candidate = Path(directory)
    fragments = ((("rule_files", OFFSITE_RULE, Path(OFFSITE_RULE_TARGET)),) if scope == "offsite-backup" else
                 (("rule_files", MONITOR_RULE, Path(MONITOR_RULE_TARGET)),) if scope == "backup-monitoring" else (
        ("scrape_config_files", PROMETHEUS_SCRAPE, Path(PROMETHEUS_SCRAPE_TARGET)),
        ("rule_files", PROMETHEUS_RULE, Path(PROMETHEUS_RULE_TARGET))))
    for key, source, target in fragments:
      engine.protected_dir(target.parent)
      stanza = f'{key}:\n  - "{target.parent}/*.yml"\n'
      require(config.count(stanza) == 1, "Shared Prometheus fragment contract missing")
      paths = [path for path in sorted(target.parent.glob("*.yml")) if path != target]
      if entries is not None:
        require(source in entries, "Revision predates Prometheus support")
        path = candidate / target.name
        path.write_bytes(entries[source])
        paths.append(path)
      replacement = key + ":" + ("\n" + "".join("  - " + json.dumps(str(path)) + "\n" for path in paths)
                                   if paths else " []\n")
      config = config.replace(stanza, replacement)
    # Shared configuration uses absolute paths; future incompatible relative
    # references fail validation. Promtool never reloads the running service.
    file = candidate / "prometheus.yml"
    file.write_text(config)
    engine.command(PROMTOOL, "check", "config", str(file))


def validate_prometheus_live():
  engine.command(PROMTOOL, "check", "config", str(PROMETHEUS_CONFIG))


class PrometheusRevisions(Revisions):
  """Only own the two project fragments. Never rewrite shared config or reload."""
  def __init__(self, root, validate=validate_prometheus_candidate,
               live=validate_prometheus_live, write=write_atomic, scope="prometheus"):
    super().__init__(scope, root, validate=validate, system=lambda: None, write=write)
    self.live = live

  def entries(self, revision):
    if revision is None:
      return None
    entries = self.stored(revision)[1]
    require(all(source in entries for source, _, _ in self.targets), "Revision predates Prometheus support")
    return entries

  def observed(self, path, mode):
    return read_protected(path, mode) if os.path.lexists(path) else None

  def expected(self, entries, source):
    return entries[source] if entries is not None else None

  def clean(self, entries):
    require(all(self.observed(path, mode) == self.expected(entries, source)
                for source, path, mode in self.targets), "Unmanaged or drifted Prometheus fragments")

  def status(self):
    result = super().status()
    try:
      entries = self.entries(result["revision"])
      self.clean(entries)
      self.validate(entries, self.scope)
      self.live()
      valid = True
    except (engine.Refusal, OSError, subprocess.SubprocessError):
      valid = False
    return {**result, "drift": result["drift"] or not valid,
            "prometheusConfigValid": valid, "prometheusReloadRequired": None}

  def plan(self, meta, entries):
    require(not os.path.lexists(self.pending), "Interrupted Prometheus operation; use recover")
    require(all(source in entries for source, _, _ in self.targets), "Revision predates Prometheus support")
    previous = self.active()
    before = self.entries(previous)
    self.clean(before)
    self.live()
    self.validate(entries, self.scope)
    changed = [str(path) for source, path, _ in self.targets
               if self.expected(before, source) != self.expected(entries, source)]
    return {"scope": self.scope, "before": previous, "revision": meta["revision"],
            "sha256": meta["sha256"], "changed": changed, "adoption": False,
            "prometheusReloadRequired": bool(changed), "daemonReloadRequired": False,
            "restartReviewRequired": False, "service": None}

  def publish(self, entries, revision):
    for source, path, mode in self.targets:
      desired = self.expected(entries, source)
      if self.observed(path, mode) == desired:
        continue
      if desired is None:
        path.unlink()
        engine.sync_directory(path.parent)
      else:
        self.write(path, desired, mode)
    self.clean(entries)
    self.live()
    if revision is None:
      self.current.unlink(missing_ok=True)
    else:
      self.write(self.current, json_bytes({"revision": revision}), 0o600)
    self.pending.unlink()
    engine.sync_directory(self.root)

  def switch(self, meta, entries, plan):
    previous, revision = plan["before"], meta["revision"]
    if previous == revision:
      return
    self.clean(self.entries(previous))
    self.write(self.pending, json_bytes({"previous": previous, "target": revision}), 0o600)
    try:
      self.publish(entries, revision)
    except BaseException:
      if os.path.lexists(self.pending):
        self.recover()
      raise

  def disable(self, check):
    require(not os.path.lexists(self.pending), "Interrupted Prometheus operation; use recover")
    previous = self.active()
    before = self.entries(previous)
    self.clean(before)
    self.live()
    self.validate(None, self.scope)
    changed = [str(path) for _, path, _ in self.targets] if previous else []
    if not check and previous:
      self.switch({"revision": None}, None, {"before": previous})
    return {"scope": self.scope, "before": previous, "revision": None,
            "changed": changed, "prometheusReloadRequired": bool(changed),
            "status": "planned" if check else "disabled"}

  def recover(self):
    record = read_json(self.pending)
    require(set(record) == {"previous", "target"}, "Invalid pending record")
    previous, revision = record["previous"], record["target"]
    require(previous != revision and self.active() in (previous, revision), "Unexpected active revision")
    before, after = self.entries(previous), self.entries(revision)
    for source, path, mode in self.targets:
      require(self.observed(path, mode) in (self.expected(before, source), self.expected(after, source)),
              "Unexpected Prometheus recovery drift")
    self.validate(before, self.scope)
    self.publish(before, previous)
    return {"scope": self.scope, "revision": previous, "status": "recovered",
            "prometheusReloadRequired": True}


def validate_monitor_candidate(entries, scope):
  validate_prometheus_candidate(entries, scope)
  if entries is None:
    return
  ast.parse(entries[MONITOR_SOURCE])
  with tempfile.TemporaryDirectory(prefix="pfc-backup-monitor-check-") as directory:
    files = []
    for unit, lines in zip(MONITOR_UNITS, (
      ("Type=oneshot", "User=root", "Group=root",
       "ExecStart=/usr/bin/python3 -I /usr/local/libexec/pfc/backup-monitoring.py",
       "ReadWritePaths=/var/lib/prometheus/node-exporter"),
      ("OnBootSec=1min", "OnCalendar=*:0/5", "Unit=pfc-backup-monitoring.service"),
    )):
      file = Path(directory) / unit
      file.write_bytes(entries[f"infra/systemd/{unit}"])
      require(all(file.read_text().splitlines().count(line) == 1 for line in lines),
              "Unexpected backup monitoring unit contract")
      files.append(str(file))
    engine.command("/usr/bin/systemd-analyze", "verify", *files)


def validate_offsite_candidate(entries, scope):
  validate_prometheus_candidate(entries, scope)
  if entries is None:
    return
  ast.parse(entries[OFFSITE_SOURCE])
  ast.parse(entries[MONITOR_SOURCE])
  contracts = (
    ("Type=oneshot", "User=root", "Group=root", "UMask=0077",
     "ExecStart=/usr/bin/python3 -I /usr/local/libexec/pfc/offsite-backup.py scheduled",
     "ReadWritePaths=/srv/pfc/production/offsite /srv/pfc/production/db"),
    ("OnCalendar=*-*-* 04:30:00 Europe/Kyiv", "Persistent=true", "Unit=pfc-offsite-backup.service"),
    ("Type=oneshot", "User=root", "Group=root", "UMask=0077",
     "ExecStart=/usr/bin/python3 -I /usr/local/libexec/pfc/offsite-monitoring.py --offsite",
     "ReadWritePaths=/var/lib/prometheus/node-exporter"),
    ("OnBootSec=1min", "OnCalendar=*:0/5", "Unit=pfc-offsite-monitoring.service"),
  )
  with tempfile.TemporaryDirectory(prefix="pfc-offsite-check-") as directory:
    files = []
    for unit, lines in zip(OFFSITE_UNITS, contracts):
      file = Path(directory) / unit
      file.write_bytes(entries[f"infra/systemd/{unit}"])
      require(all(file.read_text().splitlines().count(line) == 1 for line in lines),
              "Unexpected offsite unit contract")
      files.append(str(file))
    engine.command("/usr/bin/systemd-analyze", "verify", *files)


def monitor_unit_state(units=MONITOR_UNITS):
  state = {}
  for unit in units:
    result = subprocess.run(["/usr/bin/systemctl", "show", unit, "-p",
                             "LoadState,ActiveState,UnitFileState,NeedDaemonReload,DropInPaths,FragmentPath"],
                            capture_output=True, text=True, timeout=15, check=False)
    values = dict(line.split("=", 1) for line in result.stdout.splitlines() if "=" in line)
    require(values.get("LoadState") in ("loaded", "not-found")
            and values.get("ActiveState") in ("active", "inactive", "failed", "activating", "deactivating")
            and not values.get("DropInPaths")
            and values.get("FragmentPath") in ("", "/etc/systemd/system/" + unit),
            "Unexpected backup monitoring systemd contract")
    state[unit] = values
  return state


@contextlib.contextmanager
def output_directory(path):
  """Pin the root-owned textfile directory below the approved Prometheus parent."""
  parent = path.parent.parent
  base = parent.parent
  engine.protected_dir(base)
  flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
  base_fd = os.open(base, flags)
  try:
    parent_fd = os.open(parent.name, flags, dir_fd=base_fd)
    try:
      info = os.fstat(parent_fd)
      if info.st_mode & 0o022:
        raise engine.Refusal("Untrusted Prometheus parent")
      if (info.st_uid, info.st_gid) != (0, 0):
        try:
          account = pwd.getpwnam("prometheus")
        except KeyError as error:
          raise engine.Refusal("Missing Prometheus account for non-root parent") from error
        if (info.st_uid, info.st_gid) != (account.pw_uid, account.pw_gid):
          raise engine.Refusal("Untrusted Prometheus parent")
      directory = os.open(path.parent.name, flags, dir_fd=parent_fd)
      try:
        info = os.fstat(directory)
        if info.st_uid != 0 or info.st_gid != 0 or info.st_mode & 0o022:
          raise engine.Refusal("Untrusted textfile directory")

        def attached():
          current = os.stat(path.parent.name, dir_fd=parent_fd, follow_symlinks=False)
          if not stat.S_ISDIR(current.st_mode) or (current.st_dev, current.st_ino) != (info.st_dev, info.st_ino):
            raise engine.Refusal("Textfile directory changed")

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
    raise engine.Refusal("Untrusted monitoring output")
  return True


class BackupMonitoringRevisions(PrometheusRevisions):
  """Project-owned collector and rules. Activation/removal is explicitly reviewed."""
  def __init__(self, root, validate=validate_monitor_candidate, live=validate_prometheus_live,
               units=monitor_unit_state, write=write_atomic, output=MONITOR_OUTPUT, scope="backup-monitoring"):
    super().__init__(root, validate=validate, live=live, write=write, scope=scope)
    self.units = units
    self.output = output

  def idle(self, removing=False):
    state = self.units()
    require(all(unit["ActiveState"] in ("inactive", "failed") for unit in state.values()),
            "Stop monitoring timer and wait for collector before changing scope")
    if removing:
      require(all(unit.get("UnitFileState") in ("disabled", "", None)
                  for name, unit in state.items() if name.endswith(".timer")),
              "Disable monitoring timer before removing scope")
    return state

  def status(self):
    result = super().status()
    try:
      state = self.units()
      has_output = self.output_present()
      if result["revision"] is None and has_output:
        result["drift"] = True
      result.update(units=state, daemonReloadRequired=any(
        unit.get("NeedDaemonReload") == "yes" for unit in state.values()))
    except (engine.Refusal, OSError, subprocess.SubprocessError):
      result.update(drift=True, units=None)
    return result

  def plan(self, meta, entries):
    result = super().plan(meta, entries)
    has_output = self.output_present()
    if result["before"] is None:
      require(not has_output, "Unmanaged monitoring output")
    state = self.idle() if result["changed"] else self.units()
    result.update(units=state, daemonReloadRequired=bool(result["changed"]) or any(
      unit.get("NeedDaemonReload") == "yes" for unit in state.values()))
    return result

  def switch(self, meta, entries, plan):
    if self.active() != meta["revision"] and (entries is None or plan.get("changed")):
      self.idle(removing=entries is None)
    return super().switch(meta, entries, plan)

  def recover(self):
    self.idle()
    result = super().recover()
    return {**result, "daemonReloadRequired": True}

  def output_present(self):
    with output_directory(self.output) as (directory, _):
      return output_present(self.output, directory)

  def disable(self, check):
    self.idle(removing=True)
    previous = self.active()
    has_output = self.output_present()
    require(previous is not None or not has_output, "Unmanaged monitoring output; inspect manually")
    result = super().disable(True)
    if has_output:
      result["changed"].append(str(self.output))
      # Output is disposable; removing it before transactional config removal
      # leaves a recoverable missing sample if the config change fails.
      if not check:
        self.idle(removing=True)
        with output_directory(self.output) as (directory, attached):
          require(output_present(self.output, directory), "Monitoring output changed")
          attached()
          os.unlink(self.output.name, dir_fd=directory)
          os.fsync(directory)
    if not check:
      super().disable(False)
    return {**result, "status": "planned" if check else "disabled",
            "daemonReloadRequired": previous is not None}


@contextlib.contextmanager
def offsite_lock():
  engine.protected_dir(OFFSITE_STATE)
  info = OFFSITE_STATE.lstat()
  require(info.st_gid == 0 and stat.S_IMODE(info.st_mode) == 0o700, "Untrusted offsite directory")
  fd = os.open(OFFSITE_STATE / ".offsite.lock", os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
  try:
    info = os.fstat(fd)
    require(stat.S_ISREG(info.st_mode) and info.st_uid == 0 and info.st_gid == 0
            and stat.S_IMODE(info.st_mode) == 0o600 and info.st_nlink == 1, "Untrusted offsite lock")
    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    yield
  finally:
    os.close(fd)


@contextlib.contextmanager
def prometheus_lock():
  fd = os.open("/run/shared-prometheus-config.lock", os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
  try:
    info = os.fstat(fd)
    require(stat.S_ISREG(info.st_mode) and info.st_uid == 0 and info.st_gid == 0
            and stat.S_IMODE(info.st_mode) == 0o600 and info.st_nlink == 1, "Untrusted Prometheus lock")
    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    yield
  finally:
    os.close(fd)


@contextlib.contextmanager
def operation_locks(scope, mutation):
  engine.protected_dir(Path("/run"))
  fd = os.open("/run/pfc-infra.lock", os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
  try:
    info = os.fstat(fd)
    require(stat.S_ISREG(info.st_mode) and info.st_uid == 0 and info.st_gid == 0
            and stat.S_IMODE(info.st_mode) == 0o600 and info.st_nlink == 1, "Untrusted infra lock")
    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    with contextlib.ExitStack() as stack:
      if scope in ("prometheus", "backup-monitoring", "offsite-backup"):
        stack.enter_context(prometheus_lock())
        if scope == "offsite-backup":
          stack.enter_context(offsite_lock())
        yield
        return
      for env in (("staging", "production") if scope in ("operator", "nginx", "backup") else (scope,)):
        root = Path("/srv/pfc") / env
        if not root.exists():
          continue
        initialized_db = (root / "db").exists()
        app = root / "apps/web"
        if scope == "operator" and not initialized_db and not any(
            os.path.lexists(app / name) for name in ("current", ".deploy.lock", ".deploy-pending.json")):
          continue  # Do not initialize untouched peer-environment operation state.
        if initialized_db:
          stack.enter_context(commands.lock("pfc_staging" if env == "staging" else "pfc_prod", allow_infra_pending=True))
        deployment = engine.Deployment(env, "web")
        stack.enter_context(deployment.lock(allow_infra_pending=True))
        if mutation:
          require(not os.path.lexists(deployment.pending), "Interrupted application activation; recover first")
      yield
  finally:
    os.close(fd)


def verify_infra_host(scope, action):
  # Maintenance must remain possible when the existing runtime or operator engine
  # is outdated. The old trusted engine lacks verify_platform; keep this narrow
  # bridge for adopting the new operator revision without downgrading Node.
  host = socket.gethostname()
  if hasattr(engine, "verify_platform"):
    engine.verify_platform(host)
  else:
    require(os.geteuid() == 0, "Run installed tool as root")
    require(platform.system() == "Linux" and platform.machine() == "x86_64", "Requires Linux/amd64")
    libc, version = platform.libc_ver()
    require(libc == "glibc" and tuple(map(int, version.split("."))) >= (2, 36),
            "Requires glibc >= 2.36")
    require(Path("/proc/1/comm").read_text().strip() == "systemd", "Requires systemd")
  # Web infrastructure validation uses Node; pure Python/nginx/backup
  # infrastructure management (including status and recovery) does not.
  if scope in ("staging", "production") and action in ("install", "rollback"):
    engine.verify_host(host)


def main():
  os.umask(0o077)
  parser = argparse.ArgumentParser(prog="pfc-infra", allow_abbrev=False)
  parser.add_argument("action", choices=["install", "status", "rollback", "recover", "disable"])
  scope = parser.add_mutually_exclusive_group(required=True)
  scope.add_argument("--environment", choices=["staging", "production"])
  scope.add_argument("--scope", choices=["operator", "nginx", "backup", "prometheus", "backup-monitoring", "offsite-backup"])
  parser.add_argument("--revision")
  parser.add_argument("--sha256")
  parser.add_argument("--check", action="store_true")
  args = parser.parse_args()
  selected = args.environment or args.scope
  require(args.action != "disable" or selected in ("nginx", "prometheus", "backup-monitoring", "offsite-backup"), "Disable requires a removable scope")
  require(args.action != "disable" or args.revision is None, "Unexpected revision")
  require(args.action == "install" or args.sha256 is None, "SHA-256 only applies to delivery")
  require(args.action in ("install", "rollback", "disable") or not (args.revision or args.check), "Unexpected options")
  if args.revision:
    require(engine.REVISION.fullmatch(args.revision), "Specify a full Git revision")
  if args.action == "rollback":
    require(args.revision, "Rollback requires an explicit stored revision")
  if args.action == "install":
    require(args.sha256 and engine.DIGEST.fullmatch(args.sha256),
            "Use exact approved SHA-256 from Work delivery; receipt alone is not trust")
  verify_infra_host(selected, args.action)
  root = (LIB / "infra-operator" if selected == "operator" else
          Path("/srv/pfc/production/infra") / selected if selected in ("nginx", "backup", "prometheus", "backup-monitoring", "offsite-backup") else
          Path("/srv/pfc") / selected / "infra")
  with operation_locks(selected, args.action != "status"):
    revisions = (NginxRevisions(root) if selected == "nginx" else
                 BackupRevisions(root) if selected == "backup" else
                 PrometheusRevisions(root) if selected == "prometheus" else
                 BackupMonitoringRevisions(root) if selected == "backup-monitoring" else
                 BackupMonitoringRevisions(root, validate=validate_offsite_candidate,
                   units=lambda: monitor_unit_state(OFFSITE_UNITS), output=OFFSITE_OUTPUT,
                   scope="offsite-backup") if selected == "offsite-backup" else Revisions(selected, root))
    if args.action == "status":
      result = revisions.status()
    elif args.action == "recover":
      result = revisions.recover()
    elif args.action == "rollback":
      result = revisions.rollback(args.revision, args.check)
    elif args.action == "disable":
      result = revisions.disable(args.check)
    else:
      with commands.delivery("infra", revision=args.revision) as (meta, archive):
        require(meta["sha256"] == args.sha256, "Receipt differs from approved archive digest")
        data = archive.read(MAX_ARCHIVE + 1)
      entries = parse_bundle(data, meta)
      result = revisions.install(meta, data, entries, args.check)
    print(json.dumps(result, sort_keys=True))
    if args.action == "status" and (result["drift"] or result["pending"]):
      return 1
  return 0


if __name__ == "__main__":
  try:
    sys.exit(main())
  except (engine.Refusal, OSError, ValueError, KeyError, TypeError, SyntaxError, EOFError,
          tarfile.TarError, subprocess.SubprocessError) as error:
    print(json.dumps({"error": str(error) if isinstance(error, engine.Refusal) else
                      "Infra operation failed; inspect status and recover if pending"}), file=sys.stderr)
    sys.exit(1)
