#!/usr/bin/python3 -I
"""Trusted allowlisted infra revision installer. Never run scripts from a delivery."""
import argparse
import ast
import contextlib
import fcntl
import gzip
import grp
import hashlib
import http.client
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
PFC_ROOT = Path("/srv/pfc")
SYSTEMD_DIR = Path("/etc/systemd/system")
INFRA_LOCK = Path("/run/pfc-infra.lock")
PROMETHEUS_LOCK = Path("/run/shared-prometheus-config.lock")
ALLOY_LOCK = Path("/run/shared-alloy-config.lock")
ALLOY_DIR = Path("/etc/alloy/conf.d")
ALLOY = "/usr/bin/alloy"
ALLOY_HOST = "shared"
ALLOY_SCOPES = ("alloy-staging", "alloy-production")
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
NGINX_STAGING_SOURCE = "infra/nginx/pfc-staging.conf"
NGINX_TARGET = "/etc/nginx/sites-enabled/pfc-production.conf"
NGINX_STAGING_TARGET = "/etc/nginx/sites-enabled/pfc-staging.conf"
NGINX_HOSTS = ("pfc.viking-r.pp.ua", "pfc-staging.viking-r.pp.ua")
NGINX_SCOPE_HOSTS = {
  "nginx": NGINX_HOSTS,
  "nginx-production": ("pfc.viking-r.pp.ua",),
  "nginx-staging": ("pfc-staging.viking-r.pp.ua",),
}
NGINX_SCOPE_SOURCES = {
  "nginx": NGINX_SOURCE,
  "nginx-production": NGINX_SOURCE,
  "nginx-staging": NGINX_STAGING_SOURCE,
}
NGINX = "/usr/sbin/nginx"
MAPPINGS.extend([
  (NGINX_SOURCE, "nginx", NGINX_TARGET, "0644"),
  ("infra/nginx/verify-proxy.py", "bootstrap", None, "0644"),
])
NGINX_MAPPINGS = tuple(MAPPINGS)
BACKUP_SOURCE = "infra/backup/backup.py"
BACKUP_DELTAS = [
  (BACKUP_SOURCE, "backup", "/usr/local/sbin/pfc-db-backup", "0755"),
  (BACKUP_SOURCE, "backup", "/usr/local/sbin/pfc-db-restore", "0755"),
  ("infra/systemd/pfc-db-backup.service", "backup", "/etc/systemd/system/pfc-db-backup.service", "0644"),
  ("infra/systemd/pfc-db-backup.timer", "backup", "/etc/systemd/system/pfc-db-backup.timer", "0644"),
]
MAPPINGS.extend(BACKUP_DELTAS)
BACKUP_MAPPINGS = tuple(MAPPINGS)
PROMETHEUS_SCRAPE = "infra/prometheus/scrape/pfc.yml"
PROMETHEUS_PROD_SCRAPE = "infra/prometheus/scrape/pfc-production.yml"
PROMETHEUS_STAGING_SCRAPE = "infra/prometheus/scrape/pfc-staging.yml"
PROMETHEUS_RULE = "infra/prometheus/rules/57-pfc-web.yml"
PROMETHEUS_SCRAPE_TARGET = "/etc/prometheus/scrape.d/pfc.yml"
PROMETHEUS_PROD_SCRAPE_TARGET = "/etc/prometheus/scrape.d/pfc-production.yml"
PROMETHEUS_STAGING_SCRAPE_TARGET = "/etc/prometheus/scrape.d/pfc-staging.yml"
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
MONITOR_DELTAS = [
  (MONITOR_SOURCE, "backup-monitoring", str(LIB / "backup-monitoring.py"), "0644"),
  *((f"infra/systemd/{unit}", "backup-monitoring", f"/etc/systemd/system/{unit}", "0644")
    for unit in MONITOR_UNITS),
  (MONITOR_RULE, "backup-monitoring", MONITOR_RULE_TARGET, "0644"),
  ("infra/prometheus/tests/pfc-backup.test.yml", "bootstrap", None, "0644"),
]
MAPPINGS.extend(MONITOR_DELTAS)
COMBINED_MONITOR_MAPPINGS = tuple(MAPPINGS)
MAPPINGS = [
  *LEGACY_MAPPINGS,
  (NGINX_SOURCE, "nginx-production", NGINX_TARGET, "0644"),
  (NGINX_STAGING_SOURCE, "nginx-staging", NGINX_STAGING_TARGET, "0644"),
  ("infra/nginx/verify-proxy.py", "bootstrap", None, "0644"),
  *BACKUP_DELTAS,
  (PROMETHEUS_PROD_SCRAPE, "prometheus-production", PROMETHEUS_PROD_SCRAPE_TARGET, "0644"),
  (PROMETHEUS_RULE, "prometheus-production", PROMETHEUS_RULE_TARGET, "0644"),
  (PROMETHEUS_STAGING_SCRAPE, "prometheus-staging", PROMETHEUS_STAGING_SCRAPE_TARGET, "0644"),
  ("infra/prometheus/tests/pfc-web.test.yml", "bootstrap", None, "0644"),
  *MONITOR_DELTAS,
]
SPLIT_MONITOR_MAPPINGS = tuple(MAPPINGS)
ALLOY_MAPPINGS = [
  (f"infra/alloy/pfc-web-{env}.alloy", f"alloy-{env}",
   str(ALLOY_DIR / f"pfc-web-{env}.alloy"), "0640")
  for env in ("staging", "production")
]
MAPPINGS.extend(ALLOY_MAPPINGS)
SOURCES = {source for source, _, _, _ in (*MAPPINGS, *COMBINED_MONITOR_MAPPINGS)}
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
  # Stored pre-Nginx and legacy combined bundles must remain readable for existing scopes.
  monitor_sources = {source for source, scope, _, _ in COMBINED_MONITOR_MAPPINGS
                     if scope == "backup-monitoring" or source == "infra/prometheus/tests/pfc-backup.test.yml"}
  alloy_bundle = any(source in entries for source, _, _, _ in ALLOY_MAPPINGS)
  # Reference-only revisions contained the files in Git, but not in delivery.
  alloy_contract = b"ALLOY_MAPPINGS =" in entries.get("infra/operator/infra-revision.py", b"")
  require(alloy_contract == alloy_bundle, "Alloy manifest and bootstrap contract differ")
  mappings = (MAPPINGS if alloy_bundle else
              SPLIT_MONITOR_MAPPINGS if NGINX_STAGING_SOURCE in entries or PROMETHEUS_STAGING_SCRAPE in entries else
              COMBINED_MONITOR_MAPPINGS if monitor_sources.intersection(entries) else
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


def read_protected(path, mode, *, gid=0):
  engine.protected_dir(path.parent)
  info = path.lstat()
  require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and info.st_uid == 0
          and info.st_gid == gid and stat.S_IMODE(info.st_mode) == mode,
          "Unsafe or drifted file: " + str(path))
  return path.read_bytes()


def write_atomic(path, data, mode, *, gid=0, staging_dir=None):
  engine.protected_dir(path.parent)
  staging_dir = path.parent if staging_dir is None else Path(staging_dir)
  engine.protected_dir(staging_dir)
  with tempfile.NamedTemporaryFile(prefix=".infra-", dir=staging_dir, delete=False) as stream:
    tmp = Path(stream.name)
    try:
      stream.write(data)
      os.fchmod(stream.fileno(), mode)
      os.fchown(stream.fileno(), 0, gid)
      stream.flush()
      os.fsync(stream.fileno())
      os.replace(tmp, path)
      engine.sync_directory(path.parent)
      if staging_dir != path.parent:
        engine.sync_directory(staging_dir)
    finally:
      tmp.unlink(missing_ok=True)


def read_json(path):
  return json.loads(read_protected(path, 0o600))


def optional_protected_dir(path):
  """Validate the nearest existing directory and every ancestor; never mkdir."""
  path = Path(path)
  probe = path
  while True:
    try:
      probe.lstat()
    except FileNotFoundError:
      probe = probe.parent
      continue
    engine.protected_dir(probe)
    return probe == path


def migration_roots(root, kind):
  parts = root.parts[-3:]
  base = root.parents[2] if parts in (("production", "infra", kind), ("staging", "infra", kind)) else PFC_ROOT
  return base / "production" / "infra" / kind, base / "staging" / "infra" / kind


def migration_checkpoint(prod_root, staging_root, kind):
  # Either surviving marker protects both sides of a migration.
  records = []
  for root in (prod_root, staging_root):
    if root is not None and optional_protected_dir(root) and os.path.lexists(root / "pending.json"):
      record = read_json(root / "pending.json")
      require(isinstance(record, dict), "Invalid infra pending record")
      records.append((root, record))
  if not any("migration" in record for _, record in records):
    for _, record in records:
      require(set(record) == {"previous", "target"}
              and record["previous"] != record["target"]
              and all(value is None or (isinstance(value, str) and engine.REVISION.fullmatch(value))
                      for value in record.values()),
              "Invalid infra pending record")
    return None
  expected = {"previous", "target", "migration", "stagingIncluded"}
  for root, record in records:
    require(set(record) == expected and record["migration"] == kind
            and type(record["stagingIncluded"]) is bool
            and isinstance(record["previous"], str) and engine.REVISION.fullmatch(record["previous"])
            and isinstance(record["target"], str) and engine.REVISION.fullmatch(record["target"])
            and record["previous"] != record["target"]
            and (root != staging_root or record["stagingIncluded"]),
            "Invalid or conflicting migration pending record")
  first = records[0][1]
  require(all(record == first for _, record in records), "Conflicting migration pending records")
  require(not first["stagingIncluded"] or (staging_root is not None and staging_root.exists()),
          "Migration staging state mismatch")
  return first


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
  def __init__(self, scope, root, validate=validate_sources, system=None, write=write_atomic, *, allow_absent=False):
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
    if allow_absent:
      root_exists = optional_protected_dir(self.root)
      revisions_exist = optional_protected_dir(self.revisions)
      require(not root_exists or revisions_exist or
              not (os.path.lexists(self.current) or os.path.lexists(self.pending)),
              "Incomplete infra scope; revision storage is missing")
    else:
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


def nginx_host_counts(dump, hosts=NGINX_HOSTS):
  # Only exact names are counted; nginx itself checks conflicting listeners.
  names = nginx_names(dump)
  return tuple(names.count(host) for host in hosts)


def require_nginx_hosts(entries, scope="nginx"):
  source = NGINX_SCOPE_SOURCES[scope]
  hosts = NGINX_SCOPE_HOSTS[scope]
  require(source in entries, "Revision predates Nginx support")
  if scope == "nginx-production":
    require(NGINX_STAGING_SOURCE in entries, "Revision predates split Nginx support")
  names = nginx_names(entries[source].decode())
  require(sorted(names) == sorted(hosts * 2),
          "Nginx revision does not match approved PFC subdomains")


def validate_nginx_candidate(entries, scope):
  require_nginx_hosts(entries, scope)
  source = NGINX_SCOPE_SOURCES[scope]
  with tempfile.TemporaryDirectory(prefix="pfc-nginx-check-") as directory:
    root = Path(directory)
    # Validate the candidate with the actual installed TLS material, but route
    # isolated syntax-check logs to temporary files (no real log file creation).
    file = root / "site.conf"
    candidate = entries[source].decode()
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
  """Environment-scoped project vhost; no Nginx service reload or global file mutation."""
  def __init__(self, root, scope="nginx-production", validate=validate_nginx_candidate,
               dump=nginx_dump, write=write_atomic, *, allow_absent=False):
    super().__init__(scope, root, validate=validate, system=lambda: None, write=write, allow_absent=allow_absent)
    self.dump = dump
    self.hosts = NGINX_SCOPE_HOSTS[scope]

  def is_legacy_combined(self, revision):
    if revision is None or self.scope != "nginx-production":
      return False
    _, entries = self.stored(revision)
    return NGINX_STAGING_SOURCE not in entries

  def check_shared(self, installed, hosts=None):
    _, path, _ = self.targets[0]
    engine.protected_dir(path.parent)
    dump = self.dump()
    loaded = f"# configuration file {path}:" in dump
    require(loaded == installed, "Unexpected PFC nginx include state")
    expected_hosts = hosts or self.hosts
    require(nginx_host_counts(dump, expected_hosts) == ((2,) * len(expected_hosts) if installed else (0,) * len(expected_hosts)),
            "Unexpected PFC nginx hostname or duplicate vhost")

  def status(self):
    result = super().status()
    if self.scope in ("nginx-production", "nginx-staging"):
      checkpoint = migration_checkpoint(*migration_roots(self.root, "nginx"), "nginx")
      if checkpoint:
        result["pending"] = checkpoint
    _, target, _ = self.targets[0]
    if result["revision"] is None and os.path.lexists(target):
      result["drift"] = True
    legacy = False
    try:
      legacy = self.is_legacy_combined(result["revision"])
    except (engine.Refusal, OSError, ValueError):
      result["drift"] = True
    if legacy:
      result["migrationRequired"] = True
    result["nginxConfigValid"] = False
    try:
      self.check_shared(result["revision"] is not None, NGINX_HOSTS if legacy else self.hosts)
      result["nginxConfigValid"] = True
    except (engine.Refusal, OSError, subprocess.SubprocessError):
      result["drift"] = True
    # Disk validation cannot prove which configuration workers are running.
    result["nginxReloadRequired"] = None
    return result

  def peer_pending(self):
    if self.scope == "nginx-staging":
      return os.path.lexists(migration_roots(self.root, "nginx")[0] / "pending.json")
    if self.scope == "nginx-production":
      return os.path.lexists(migration_roots(self.root, "nginx")[1] / "pending.json")
    return False

  def plan(self, meta, entries):
    require_nginx_hosts(entries, self.scope)
    require(not os.path.lexists(self.pending) and not self.peer_pending(), "Interrupted infra install; use recover")
    _, target, _ = self.targets[0]
    current = self.active()
    if current:
      require(not self.is_legacy_combined(current),
              "Legacy combined nginx revision is active; run pfc-infra migrate --scope=nginx first")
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
    require(not os.path.lexists(self.pending) and not self.peer_pending(), "Interrupted infra install; use recover")
    previous = self.active()
    require(previous is not None, "No active nginx revision")
    require(not self.is_legacy_combined(previous),
            "Legacy combined nginx revision is active; run pfc-infra migrate --scope=nginx first")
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
    if self.scope in ("nginx-production", "nginx-staging"):
      roots = migration_roots(self.root, "nginx")
      if migration_checkpoint(*roots, "nginx"):
        return recover_nginx_migration(*roots, validate=self.validate, dump=self.dump, write=self.write)
    require(os.path.lexists(self.pending), "No pending nginx operation in selected environment; inspect peer status")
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


PROMETHEUS_SCOPE_FRAGMENTS = {
  "backup-monitoring": (("rule_files", MONITOR_RULE, Path(MONITOR_RULE_TARGET)),),
  "prometheus": (
    ("scrape_config_files", PROMETHEUS_SCRAPE, Path(PROMETHEUS_SCRAPE_TARGET)),
    ("rule_files", PROMETHEUS_RULE, Path(PROMETHEUS_RULE_TARGET)),
  ),
  "prometheus-production": (
    ("scrape_config_files", PROMETHEUS_PROD_SCRAPE, Path(PROMETHEUS_PROD_SCRAPE_TARGET)),
    ("rule_files", PROMETHEUS_RULE, Path(PROMETHEUS_RULE_TARGET)),
  ),
  "prometheus-staging": (
    ("scrape_config_files", PROMETHEUS_STAGING_SCRAPE, Path(PROMETHEUS_STAGING_SCRAPE_TARGET)),
  ),
  "prometheus-migrate": (
    ("scrape_config_files", PROMETHEUS_PROD_SCRAPE, Path(PROMETHEUS_PROD_SCRAPE_TARGET)),
    ("scrape_config_files", PROMETHEUS_STAGING_SCRAPE, Path(PROMETHEUS_STAGING_SCRAPE_TARGET)),
    ("rule_files", PROMETHEUS_RULE, Path(PROMETHEUS_RULE_TARGET)),
  ),
  "prometheus-migrate-production": (
    ("scrape_config_files", PROMETHEUS_PROD_SCRAPE, Path(PROMETHEUS_PROD_SCRAPE_TARGET)),
    ("rule_files", PROMETHEUS_RULE, Path(PROMETHEUS_RULE_TARGET)),
  ),
}


def validate_prometheus_candidate(entries, scope):
  """Validate the complete prospective configuration without touching live files."""
  engine.protected_dir(PROMETHEUS_CONFIG.parent)
  info = PROMETHEUS_CONFIG.lstat()
  require(stat.S_ISREG(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o022,
          "Untrusted shared Prometheus configuration")
  config = PROMETHEUS_CONFIG.read_text()
  with tempfile.TemporaryDirectory(prefix="pfc-prometheus-check-") as directory:
    candidate = Path(directory)
    fragments = PROMETHEUS_SCOPE_FRAGMENTS[scope]
    by_key = {}
    for key, source, target in fragments:
      by_key.setdefault(key, []).append((source, target))
    extra_exclude = {Path(PROMETHEUS_SCRAPE_TARGET)} if scope in ("prometheus-migrate", "prometheus-migrate-production") else set()
    for key, items in by_key.items():
      parent = items[0][1].parent
      engine.protected_dir(parent)
      stanza = f'{key}:\n  - "{parent}/*.yml"\n'
      require(config.count(stanza) == 1, "Shared Prometheus fragment contract missing")
      excluded = {target for _, target in items} | extra_exclude
      paths = [path for path in sorted(parent.glob("*.yml")) if path not in excluded]
      if entries is not None:
        for source, target in items:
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
  """Only own the selected project fragments. Never rewrite shared config or reload."""
  def __init__(self, root, validate=validate_prometheus_candidate,
               live=validate_prometheus_live, write=write_atomic, scope="prometheus-production", *, allow_absent=False):
    super().__init__(scope, root, validate=validate, system=lambda: None, write=write, allow_absent=allow_absent)
    self.live = live

  def is_legacy_combined(self, revision):
    if revision is None or self.scope != "prometheus-production":
      return False
    _, entries = self.stored(revision)
    return PROMETHEUS_SCRAPE in entries

  def has_legacy_overlap(self):
    if os.path.lexists(PROMETHEUS_SCRAPE_TARGET):
      return True
    if self.scope == "prometheus-staging":
      prod_root = self.root.parents[2] / "production/infra/prometheus" if self.root.parts[-3:] == ("staging", "infra", "prometheus") else Path("/srv/pfc/production/infra/prometheus")
      prod_current = prod_root / "current.json"
      if os.path.lexists(prod_current):
        prod_rev = read_json(prod_current).get("revision")
        if prod_rev and os.path.lexists(prod_root / "revisions" / prod_rev):
          _, prod_entries = PrometheusRevisions(prod_root, validate=lambda *_: None, live=lambda: None, write=self.write, scope="prometheus-production").stored(prod_rev)
          if PROMETHEUS_SCRAPE in prod_entries:
            return True
    return False

  def entries(self, revision):
    if revision is None:
      return None
    entries = self.stored(revision)[1]
    targets = ([(PROMETHEUS_SCRAPE, Path(PROMETHEUS_SCRAPE_TARGET), 0o644),
                (PROMETHEUS_RULE, Path(PROMETHEUS_RULE_TARGET), 0o644)]
               if self.is_legacy_combined(revision) else self.targets)
    require(all(source in entries for source, _, _ in targets), "Revision predates Prometheus support")
    return entries

  def observed(self, path, mode):
    return read_protected(path, mode) if os.path.lexists(path) else None

  def expected(self, entries, source):
    return entries[source] if entries is not None else None

  def clean(self, entries, targets=None):
    require(all(self.observed(path, mode) == self.expected(entries, source)
                for source, path, mode in (targets or self.targets)), "Unmanaged or drifted Prometheus fragments")

  def status(self):
    revision = self.active()
    legacy = False
    try:
      legacy = self.is_legacy_combined(revision)
    except (engine.Refusal, OSError, ValueError):
      legacy = False
    check_targets = ([(PROMETHEUS_SCRAPE, Path(PROMETHEUS_SCRAPE_TARGET), 0o644),
                      (PROMETHEUS_RULE, Path(PROMETHEUS_RULE_TARGET), 0o644)]
                     if legacy else self.targets)
    validate_scope = "prometheus" if legacy else self.scope
    installed = None
    drift = False
    valid = False
    try:
      entries = self.entries(revision)
      installed = [{"target": str(path), "matches": self.observed(path, mode) == self.expected(entries, source)}
                   for source, path, mode in check_targets]
      drift = any(not item["matches"] for item in installed)
      if ((self.scope == "prometheus-staging" and self.has_legacy_overlap()) or
          (self.scope == "prometheus-production" and revision is None and os.path.lexists(PROMETHEUS_SCRAPE_TARGET))):
        drift = True
      self.clean(entries, check_targets)
      self.validate(entries, validate_scope)
      self.live()
      valid = True
    except (engine.Refusal, OSError, subprocess.SubprocessError):
      drift = True
      valid = False
    checkpoint = (migration_checkpoint(*migration_roots(self.root, "prometheus"), "prometheus")
                  if self.scope in ("prometheus-production", "prometheus-staging") else None)
    result = {"scope": self.scope, "revision": revision, "installed": installed,
              "drift": drift, "serviceContractValid": True,
              "pending": checkpoint or (read_json(self.pending) if os.path.lexists(self.pending) else None),
              "service": None, "daemonReloadRequired": False, "restartReviewRequired": False,
              "prometheusConfigValid": valid, "prometheusReloadRequired": None}
    if legacy or (self.scope == "prometheus-staging" and self.has_legacy_overlap()):
      result["migrationRequired"] = True
    return result

  def peer_pending(self):
    if self.scope == "prometheus-staging":
      return os.path.lexists(migration_roots(self.root, "prometheus")[0] / "pending.json")
    if self.scope == "prometheus-production":
      return os.path.lexists(migration_roots(self.root, "prometheus")[1] / "pending.json")
    return False

  def plan(self, meta, entries):
    require(not os.path.lexists(self.pending) and not self.peer_pending(), "Interrupted Prometheus operation; use recover")
    require(not self.has_legacy_overlap(),
            "Legacy combined prometheus revision is active; run pfc-infra migrate --scope=prometheus first")
    require(all(source in entries for source, _, _ in self.targets), "Revision predates Prometheus support")
    previous = self.active()
    require(not self.is_legacy_combined(previous),
            "Legacy combined prometheus revision is active; run pfc-infra migrate --scope=prometheus first")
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
    require(not os.path.lexists(self.pending) and not self.peer_pending(), "Interrupted Prometheus operation; use recover")
    previous = self.active()
    require(not self.is_legacy_combined(previous),
            "Legacy combined prometheus revision is active; run pfc-infra migrate --scope=prometheus first")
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
    if self.scope in ("prometheus-production", "prometheus-staging"):
      roots = migration_roots(self.root, "prometheus")
      if migration_checkpoint(*roots, "prometheus"):
        return recover_prometheus_migration(*roots, validate=self.validate, live=self.live, write=self.write)
    require(os.path.lexists(self.pending), "No pending Prometheus operation in selected environment; inspect peer status")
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


def monitor_unit_state():
  state = {}
  for unit in MONITOR_UNITS:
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
               units=monitor_unit_state, write=write_atomic, output=MONITOR_OUTPUT):
    super().__init__(root, validate=validate, live=live, write=write, scope="backup-monitoring")
    self.units = units
    self.output = output

  def idle(self, removing=False):
    state = self.units()
    require(all(unit["ActiveState"] in ("inactive", "failed") for unit in state.values()),
            "Stop monitoring timer and wait for collector before changing scope")
    if removing:
      require(state[MONITOR_UNITS[1]].get("UnitFileState") in ("disabled", "", None),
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


def alloy_group():
  collector = pwd.getpwnam("alloy")
  gid = grp.getgrnam("alloy").gr_gid
  require(collector.pw_uid != 0 and gid != 0 and collector.pw_gid == gid, "Unexpected Alloy identity")
  return gid


def alloy_snapshot(directory, gid):
  engine.protected_dir(directory)
  info = directory.lstat()
  require(info.st_gid == gid and stat.S_IMODE(info.st_mode) == 0o750, "Unsafe Alloy configuration directory")
  result = {}
  for path in sorted(directory.iterdir()):
    require(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]*\.alloy", path.name) is not None,
            "Unexpected entry in Alloy configuration directory")
    require(path.lstat().st_size <= 1024 * 1024, "Alloy fragment exceeds size limit")
    result[path.name] = read_protected(path, 0o640, gid=gid)
    require(result[path.name], "Empty Alloy fragment")
  require(len(result) <= 64 and sum(map(len, result.values())) <= MAX_EXPANDED,
          "Alloy configuration exceeds validation limits")
  require(len({"base.alloy", "00-base.alloy"}.intersection(result)) == 1, "Missing or ambiguous Shared Alloy base")
  return result


def validate_alloy_directory(directory):
  engine.protected_dir(Path(ALLOY).parent)
  binary = Path(ALLOY).lstat()
  require(stat.S_ISREG(binary.st_mode) and binary.st_uid == 0 and not binary.st_mode & 0o022,
          "Untrusted Alloy binary")
  require(re.search(r"\bversion v1\.23\.0\b", engine.command(ALLOY, "--version")),
          "Unreviewed Alloy version")
  for args in ([ALLOY, "validate", str(directory)],
               ["/usr/sbin/runuser", "-u", "alloy", "--", ALLOY, "validate", str(directory)]):
    result = subprocess.run(args, cwd="/", capture_output=True, timeout=45, check=False)
    require(result.returncode == 0, "Alloy native full-directory validation failed")


def validate_alloy_prospective(snapshot, gid):
  # Native validation includes every real peer; never stage a temporary file
  # or backup inside the active configuration directory.
  with tempfile.TemporaryDirectory(prefix="pfc-alloy-check-") as temp:
    directory = Path(temp)
    os.chown(directory, 0, gid)
    directory.chmod(0o750)
    for name, data in snapshot.items():
      path = directory / name
      path.write_bytes(data)
      os.chown(path, 0, gid)
      path.chmod(0o640)
    validate_alloy_directory(directory)


# Source-only host contract: no CLI/environment path override. Keep the
# generic root-protected infrastructure guard unchanged.
NGINX_LOG_DIRECTORY = Path("/var/log/nginx")


def alloy_source_acl(path):
  # Numeric IDs avoid locale/NSS name ambiguity. The ACL mask is an explicit
  # entry; strip only getfacl's effective-rights comment (not the mask).
  output = engine.command("/usr/bin/getfacl", "-cpn", "--", str(path))
  entries = [line.split("#", 1)[0].strip() for line in output.splitlines() if line.strip()]
  require(len(entries) == len(set(entries)), "Duplicate Alloy source ACL entry")
  return set(entries)


def alloy_source_identity(info):
  return (info.st_dev, info.st_ino, info.st_mode, info.st_uid, info.st_gid, info.st_nlink)


def alloy_source_nonwritable(path):
  result = subprocess.run(["/usr/sbin/runuser", "-u", "alloy", "--", "/usr/bin/test", "-w", str(path)],
                          capture_output=True, timeout=15, check=False)
  require(result.returncode == 1, "Alloy log source is writable or permission probe failed")


def validate_nginx_log_sources(env):
  require(env in ("staging", "production"), "Unexpected Alloy source environment")
  directory = NGINX_LOG_DIRECTORY
  log_root = directory.parent
  # /var and every ancestor must still meet the existing strict contract.
  engine.protected_dir(log_root.parent)
  observed = {}
  info = log_root.lstat()
  require(stat.S_ISDIR(info.st_mode) and info.st_uid == 0, "Unsafe system log root")
  if info.st_mode & 0o022:
    # Only the exact Shared distro-managed /var/log exception is accepted.
    # Root and the designated syslog service are the trusted write principals,
    # not every system UID or arbitrary group-writable directory.
    group = grp.getgrnam("syslog")
    service = pwd.getpwnam("syslog")
    require(info.st_gid == group.gr_gid and stat.S_IMODE(info.st_mode) == 0o775
            and service.pw_uid != 0 and service.pw_gid == group.gr_gid
            and set(group.gr_mem) <= {"syslog"}
            and {entry.pw_name for entry in pwd.getpwall() if entry.pw_gid == group.gr_gid} == {"syslog"},
            "Untrusted system log writer or root mode")
    for user in ("alloy", "www-data"):
      account = pwd.getpwnam(user)
      require(group.gr_gid not in os.getgrouplist(user, account.pw_gid),
              "Unexpected syslog group membership")
    require(alloy_source_acl(log_root) == {"user::rwx", "group::rwx", "other::r-x"},
            "Untrusted system log root ACL")
  else:
    engine.protected_dir(log_root)
  observed[log_root] = alloy_source_identity(info)
  alloy_source_nonwritable(log_root)

  adm = grp.getgrnam("adm").gr_gid
  alloy = pwd.getpwnam("alloy").pw_uid
  info = directory.lstat()
  require(stat.S_ISDIR(info.st_mode) and info.st_uid == 0 and info.st_gid == adm
          and stat.S_IMODE(info.st_mode) == 0o755, "Unsafe dedicated Nginx log directory")
  require(alloy_source_acl(directory) == {
    "user::rwx", "group::r-x", "other::r-x",
    "default:user::rwx", f"default:user:{alloy}:r--", "default:group::r-x",
    "default:mask::r-x", "default:other::r-x",
  }, "Unsafe Nginx log directory ACL")
  observed[directory] = alloy_source_identity(info)
  alloy_source_nonwritable(directory)

  for suffix in ("access", "error"):
    path = directory / f"pfc-{env}.{suffix}.log"
    info = path.lstat()
    require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1
            and info.st_uid == pwd.getpwnam("www-data").pw_uid
            and info.st_gid == adm and stat.S_IMODE(info.st_mode) == 0o640,
            "Unsafe Alloy log source metadata")
    acl = alloy_source_acl(path)
    # An inherited group execute bit may remain masked off by the 0640 create
    # mode; the exact mask and named Alloy read ACL must not grant write.
    expected = {"user::rw-", f"user:{alloy}:r--", "mask::r--", "other::---"}
    require(acl in (expected | {"group::r--"}, expected | {"group::r-x"}),
            "Unsafe Alloy log source ACL")
    observed[path] = alloy_source_identity(info)
    engine.command("/usr/sbin/runuser", "-u", "alloy", "--", "/usr/bin/test", "-r", str(path))
    alloy_source_nonwritable(path)
  # Do not accept a replacement or rotation *during* this validation. This
  # does not pin the running collector to one inode: later natural rotation
  # is part of the approved trust in root/syslog and must be checked live.
  engine.protected_dir(log_root.parent)
  require(all(alloy_source_identity(path.lstat()) == identity for path, identity in observed.items()),
          "Alloy log source changed during validation; re-plan")


def validate_alloy_sources(env, base):
  require(not os.path.lexists(Path(base) / env / "apps/web/.deploy-pending.json"),
          "Interrupted selected Web deployment; recover first")
  require(has_web_evidence(env, base), "Selected PFC Web environment is not installed")
  validate_nginx_log_sources(env)


def alloy_request(method, path):
  # Exact local endpoint; no proxy, redirect, credentials, or raw response diagnostics.
  connection = http.client.HTTPConnection("127.0.0.1", 12345, timeout=20)
  try:
    connection.request(method, path)
    response = connection.getresponse()
    require(response.status == 200, "Alloy private endpoint rejected request")
    response.read(4096)
  except (http.client.HTTPException, OSError):
    raise engine.Refusal("Alloy private endpoint unavailable") from None
  finally:
    connection.close()


def alloy_service_identity(directory):
  output = engine.command("/usr/bin/systemctl", "show", "alloy.service", "-p",
                          "LoadState,ActiveState,MainPID,User,Group,NeedDaemonReload")
  state = dict(line.split("=", 1) for line in output.splitlines())
  pid = state.get("MainPID", "")
  require(state.get("LoadState") == "loaded" and state.get("ActiveState") == "active"
          and state.get("User") == "alloy" and state.get("Group") in ("", "alloy")
          and state.get("NeedDaemonReload") == "no" and re.fullmatch(r"[1-9][0-9]*", pid),
          "Unexpected Alloy service identity")
  process = Path("/proc") / pid
  require((process / "exe").resolve(strict=True) == Path(ALLOY).resolve(strict=True),
          "Unexpected running Alloy executable")
  args = (process / "cmdline").read_bytes().rstrip(b"\0").split(b"\0")
  require(len(args) >= 3 and args[1] == b"run" and args[-1] == os.fsencode(directory)
          and args.count(b"--server.http.listen-addr=127.0.0.1:12345") == 1
          and sum(arg.startswith(b"--server.http.listen-addr") for arg in args) == 1,
          "Alloy does not use the reviewed private directory configuration")
  alloy_request("GET", "/-/ready")
  return pid


def reload_alloy(directory):
  pid = alloy_service_identity(directory)
  alloy_request("POST", "/-/reload")
  require(alloy_service_identity(directory) == pid, "Alloy process changed during reload")


class AlloyRevisions(Revisions):
  """One selected fragment, existing immutable revision store, explicit reload."""
  PHASES = ("publishing", "prepared", "activating", "restoring", "rollback-prepared", "rollback-activating")

  def __init__(self, root, scope, *, directory=None, gid=None, validate=validate_alloy_prospective,
               live=validate_alloy_directory, sources=validate_alloy_sources,
               reload=reload_alloy, write=write_atomic):
    require(scope in ALLOY_SCOPES, "Invalid Alloy environment scope")
    super().__init__(scope, root, system=lambda: None, write=write, allow_absent=True)
    self.env = scope.removeprefix("alloy-")
    self.base = self.root.parents[2]
    self.directory = ALLOY_DIR if directory is None else Path(directory)
    self.gid = alloy_group() if gid is None else gid
    require(len(self.targets) == 1, "Invalid trusted Alloy target mapping")
    source, target, self.mode = self.targets[0]
    self.source = source
    self.target = self.directory / target.name
    self.validate_candidate = validate
    self.live = live
    self.sources = sources
    self.reload = reload

  def entries(self, revision):
    if revision is None:
      return None
    _, entries = self.stored(revision)
    require(all(source in entries for source, _, _, _ in ALLOY_MAPPINGS),
            "Revision predates Alloy delivery support")
    return entries

  def desired(self, revision):
    entries = self.entries(revision)
    return entries[self.source] if entries is not None else None

  def snapshot(self):
    return alloy_snapshot(self.directory, self.gid)

  def peer_hashes(self, snapshot):
    return {name: sha(data) for name, data in snapshot.items() if name != self.target.name}

  def prospective(self, snapshot, desired):
    result = dict(snapshot)
    if desired is None:
      result.pop(self.target.name, None)
    else:
      result[self.target.name] = desired
    self.validate_candidate(result, self.gid)
    return result

  def require_snapshot(self, expected):
    require(self.snapshot() == expected, "Alloy configuration changed; recover or re-plan")

  def peer_pending(self):
    other = "production" if self.env == "staging" else "staging"
    root = self.base / other / "infra/alloy"
    optional_protected_dir(root)
    return os.path.lexists(root / "pending.json")

  def require_no_pending(self):
    require(not os.path.lexists(self.pending) and not self.peer_pending(),
            "Pending Alloy operation; activate or recover the selected environment first")

  def record(self):
    record = read_json(self.pending)
    require(isinstance(record, dict) and set(record) == {"previous", "target", "phase", "peers"}
            and record["phase"] in self.PHASES and record["previous"] != record["target"]
            and all(value is None or (isinstance(value, str) and engine.REVISION.fullmatch(value))
                    for value in (record["previous"], record["target"]))
            and isinstance(record["peers"], dict)
            and all(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]*\.alloy", name)
                    and name != self.target.name and isinstance(digest, str) and engine.DIGEST.fullmatch(digest)
                    for name, digest in record["peers"].items()),
            "Invalid Alloy pending record")
    require(self.active() in (record["previous"], record["target"]), "Unexpected Alloy committed revision")
    return record

  def checkpoint(self, record, phase):
    record = {**record, "phase": phase}
    self.write(self.pending, json_bytes(record), 0o600)
    return record

  def store_root(self):
    # Only the already installed selected environment can acquire an Alloy
    # revision directory. No bootstrap or peer directory creation.
    engine.protected_dir(self.root.parent)
    for directory in (self.root, self.revisions):
      if not optional_protected_dir(directory):
        directory.mkdir(mode=0o700)
        engine.sync_directory(directory.parent)
      engine.protected_dir(directory)

  def clean_snapshot(self, revision):
    snapshot = self.snapshot()
    require(snapshot.get(self.target.name) == self.desired(revision),
            "Unmanaged or drifted Alloy fragment")
    self.live(self.directory)
    self.require_snapshot(snapshot)
    return snapshot

  def plan(self, meta, entries):
    self.require_no_pending()
    require(all(source in entries for source, _, _, _ in ALLOY_MAPPINGS),
            "Revision predates Alloy delivery support")
    self.sources(self.env, self.base)
    engine.protected_dir(self.root.parent)
    previous = self.active()
    snapshot = self.clean_snapshot(previous)
    desired = entries[self.source]
    self.prospective(snapshot, desired)
    self.require_snapshot(snapshot)
    return {"scope": self.scope, "before": previous, "revision": meta["revision"],
            "sha256": meta["sha256"], "changed": [str(self.target)] if snapshot.get(self.target.name) != desired else [],
            "peers": self.peer_hashes(snapshot), "alloyReloadRequired": previous != meta["revision"],
            "adoption": False}

  def install(self, meta, data, entries, check):
    plan = self.plan(meta, entries)
    if check:
      return plan
    self.store_root()
    self.save(meta, data)
    self.switch(meta, entries, plan)
    return {**plan, "status": "prepared" if self.pending.exists() else "unchanged"}

  def rollback(self, revision, check):
    meta, entries = self.stored(revision)
    plan = self.plan(meta, entries)
    if not check:
      self.switch(meta, entries, plan)
    return {**plan, "status": "planned" if check else "prepared" if self.pending.exists() else "unchanged"}

  def disable(self, check):
    self.require_no_pending()
    previous = self.active()
    snapshot = self.clean_snapshot(previous)
    self.prospective(snapshot, None)
    self.require_snapshot(snapshot)
    plan = {"scope": self.scope, "before": previous, "revision": None,
            "peers": self.peer_hashes(snapshot), "changed": [str(self.target)] if previous else [],
            "alloyReloadRequired": previous is not None}
    if not check and previous:
      self.switch({"revision": None}, None, plan)
    return {**plan, "status": "planned" if check else "prepared" if self.pending.exists() else "unchanged"}

  def replace_owned(self, snapshot, desired):
    expected = self.prospective(snapshot, desired)
    self.require_snapshot(snapshot)
    if snapshot.get(self.target.name) != desired:
      if desired is None:
        self.target.unlink()
        engine.sync_directory(self.directory)
      else:
        self.write(self.target, desired, self.mode, gid=self.gid, staging_dir=self.directory.parent)
    self.require_snapshot(expected)
    self.live(self.directory)
    self.require_snapshot(expected)
    return expected

  def switch(self, meta, entries, plan):
    previous, revision = plan["before"], meta["revision"]
    self.require_no_pending()
    require(self.active() == previous, "Alloy revision changed; re-plan")
    snapshot = self.clean_snapshot(previous)
    require(self.peer_hashes(snapshot) == plan["peers"], "Alloy peers changed; re-plan")
    if previous == revision:
      return
    desired = entries[self.source] if entries is not None else None
    # The immutable archive already exists. Persist intent before publishing.
    require(self.desired(revision) == desired, "Stored Alloy candidate differs")
    record = self.checkpoint({"previous": previous, "target": revision, "peers": plan["peers"]}, "publishing")
    try:
      self.replace_owned(snapshot, desired)
      self.checkpoint(record, "prepared")
    except Exception:
      # Only restores the owned bytes. Reload of the restored state requires
      # a separate explicit activate; the pending marker survives.
      self.recover()
      raise

  def recover(self):
    require(not self.peer_pending(), "Conflicting peer Alloy operation")
    record = self.record()
    snapshot = self.snapshot()
    before, after = self.desired(record["previous"]), self.desired(record["target"])
    require(self.peer_hashes(snapshot) == record["peers"]
            and snapshot.get(self.target.name) in (before, after), "Unexpected Alloy recovery drift")
    self.checkpoint(record, "restoring")
    self.replace_owned(snapshot, before)
    self.checkpoint(record, "rollback-prepared")
    return {"scope": self.scope, "revision": record["previous"], "status": "rollback-prepared",
            "alloyReloadRequired": True}

  def activate(self):
    require(not self.peer_pending(), "Conflicting peer Alloy operation")
    record = self.record()
    require(record["phase"] in ("prepared", "rollback-prepared"),
            "Interrupted Alloy operation; recover before activation")
    restoring = record["phase"] == "rollback-prepared"
    revision = record["previous"] if restoring else record["target"]
    snapshot = self.snapshot()
    require(self.peer_hashes(snapshot) == record["peers"]
            and snapshot.get(self.target.name) == self.desired(revision), "Alloy activation drift")
    if revision is not None and not restoring:
      self.sources(self.env, self.base)
    self.live(self.directory)
    self.require_snapshot(snapshot)
    self.checkpoint(record, "rollback-activating" if restoring else "activating")
    try:
      self.reload(self.directory)
      self.require_snapshot(snapshot)
      if revision is None:
        self.current.unlink(missing_ok=True)
        engine.sync_directory(self.root)
      else:
        self.write(self.current, json_bytes({"revision": revision}), 0o600)
    except Exception:
      self.recover()
      raise
    # The current pointer has been durably committed after successful reload.
    # If unlink fails the surviving marker still blocks subsequent operations.
    self.pending.unlink()
    engine.sync_directory(self.root)
    return {"scope": self.scope, "revision": revision, "status": "reload-acknowledged",
            "alloyReloadRequired": False, "ingestionVerified": False}

  def status(self):
    revision = self.active()
    record = self.record() if os.path.lexists(self.pending) else None
    peer = self.peer_pending()
    valid = False
    drift = False
    disk_revision = None
    disk_known = False
    try:
      snapshot = self.snapshot()
      observed = snapshot.get(self.target.name)
      if record:
        require(self.peer_hashes(snapshot) == record["peers"], "Alloy peer drift")
        # Stable phases require the exact intended disk identity; only
        # interrupted publication/recovery can have either known byte set.
        if record["phase"] in ("prepared", "activating"):
          possible = (record["target"],)
        elif record["phase"] in ("rollback-prepared", "rollback-activating"):
          possible = (record["previous"],)
        else:
          possible = (record["previous"], record["target"])
        for candidate in possible:
          if observed == self.desired(candidate):
            disk_revision, disk_known = candidate, True
            break
      elif observed == self.desired(revision):
        disk_revision, disk_known = revision, True
      require(disk_known, "Unmanaged or drifted Alloy fragment")
      self.live(self.directory)
      self.require_snapshot(snapshot)
      valid = True
    except (engine.Refusal, OSError, ValueError, subprocess.SubprocessError):
      drift = True
    return {"scope": self.scope, "revision": revision, "lastReloadAcknowledgedRevision": revision,
            "onDiskRevision": disk_revision, "onDiskKnown": disk_known, "drift": drift,
            "pending": record or ({"peerPending": True} if peer else None),
            "alloyConfigValid": valid, "effectiveRevisionVerified": False,
            "alloyReloadRequired": bool(record or peer)}


def has_web_evidence(env, base=None, systemd_dir=None):
  """Distinguish absent Web from incomplete or untrusted installation evidence."""
  base = PFC_ROOT if base is None else Path(base)
  systemd_dir = SYSTEMD_DIR if systemd_dir is None else Path(systemd_dir)
  require(env in ("staging", "production"), "Invalid Web environment")
  stage = base / env
  deployment = engine.Deployment(env, "web", root=base)
  unit = systemd_dir / deployment.service
  optional_protected_dir(stage)
  optional_protected_dir(deployment.directory)
  optional_protected_dir(systemd_dir)
  # DB-only and empty component directories are not Web installation evidence.
  installed_revisions = []
  for scope, root in ((env, stage / "infra"),
                      (f"nginx-{env}", stage / "infra/nginx"),
                      (f"prometheus-{env}", stage / "infra/prometheus")):
    if not optional_protected_dir(root):
      continue
    require(not os.path.lexists(root / "pending.json"),
            f"Interrupted {env} infrastructure operation; recover first")
    if os.path.lexists(root / "current.json"):
      revision = Revisions(scope, root)
      active = revision.active()
      _, entries = revision.stored(active)
      require(all(source in entries for source, _, _ in revision.targets),
              f"{env.title()} infrastructure revision lacks scope files")
      installed_revisions.append((scope, entries))
  current_present = os.path.lexists(deployment.current)
  unit_present = os.path.lexists(unit)
  if not (installed_revisions or current_present or unit_present):
    return False
  require(unit_present, f"{env.title()} Web evidence is incomplete: missing service unit")
  engine.protected_dir(deployment.releases)
  unit_bytes = read_protected(unit, 0o644)
  lines = unit_bytes.decode().splitlines()
  for line in (f"User=pfc-web-{env}", f"Group=pfc-web-{env}",
               f"WorkingDirectory=/srv/pfc/{env}/apps/web/current",
               f"EnvironmentFile=/srv/pfc/{env}/shared/config/web.env",
               f"ExecStartPre=/usr/bin/node /usr/local/libexec/pfc/{env}/web-preflight.mjs {env}",
               "ExecStart=/usr/bin/node apps/web/server.js"):
    key = line.split("=", 1)[0]
    require([value.strip() for value in lines if value.strip().startswith(key + "=")] == [line],
            f"Unexpected {env} Web unit identity")
  for scope, entries in installed_revisions:
    if scope == env:
      require(unit_bytes == entries[f"infra/systemd/pfc-web-{env}.service"],
              f"{env.title()} Web unit differs from its active revision")
  if current_present:
    require(deployment.current.lstat().st_uid == 0, f"Untrusted {env} Web release pointer")
    require(deployment.selected() is not None, f"Invalid {env} Web release pointer")
  return True


def has_staging_evidence(base=None, systemd_dir=None):
  return has_web_evidence("staging", base, systemd_dir)


def nginx_migration_selection():
  # A pending activation is never proof of an absent or quiescent peer.
  for env in ("staging", "production"):
    require(not os.path.lexists(PFC_ROOT / env / "apps/web/.deploy-pending.json"),
            "Interrupted application activation; recover first")
  return has_staging_evidence()


def migrate_nginx(prod_root, staging_root, meta, data, entries, check,
                  validate=validate_nginx_candidate, dump=nginx_dump, write=write_atomic):
  require(NGINX_STAGING_SOURCE in entries, "Target revision predates split Nginx support")
  prod = NginxRevisions(prod_root, scope="nginx-production", validate=validate, dump=dump, write=write)
  staging_included = staging_root is not None and Path(staging_root).exists()
  staging = (NginxRevisions(staging_root, scope="nginx-staging", validate=validate, dump=dump, write=write)
             if staging_included else None)
  require(not os.path.lexists(prod.pending) and not prod.peer_pending()
          and (not staging or not os.path.lexists(staging.pending)),
          "Interrupted nginx operation; use recover")
  previous = prod.active()
  require(previous is not None and prod.is_legacy_combined(previous),
          "No active legacy combined nginx revision to migrate")
  _, prod_target, prod_mode = prod.targets[0]
  staging_target = Path(NGINX_STAGING_TARGET)
  if staging:
    require(staging.active() is None, "Staging nginx is already split")
    _, staging_target, staging_mode = staging.targets[0]
    require(not os.path.lexists(staging_target), "Existing unmanaged staging nginx vhost")
  else:
    require(not os.path.lexists(staging_target), "Existing staging nginx vhost without staging infra")
  before = prod.stored(previous)[1]
  prod.require_clean(before)
  prod.check_shared(True, NGINX_HOSTS)
  validate(entries, "nginx-production")
  if staging:
    validate(entries, "nginx-staging")
  changed = [str(prod_target), str(staging_target)] if staging else [str(prod_target)]
  plan = {
    "scope": "nginx", "action": "migrate", "before": previous,
    "revision": meta["revision"], "sha256": meta["sha256"],
    "stagingIncluded": staging_included, "changed": changed,
    "nginxReloadRequired": True, "status": "planned" if check else "migrated",
  }
  if check:
    return plan
  prod.save(meta, data)
  if staging:
    staging.save(meta, data)
  pending_payload = json_bytes({"previous": previous, "target": meta["revision"],
                                "migration": "nginx", "stagingIncluded": staging_included})
  write(prod.pending, pending_payload, 0o600)
  if staging:
    write(staging.pending, pending_payload, 0o600)
  try:
    write(prod_target, entries[NGINX_SOURCE], prod_mode)
    if staging:
      write(staging_target, entries[NGINX_STAGING_SOURCE], staging_mode)
      staging.require_clean(entries)
      staging.check_shared(True)
    prod.require_clean(entries)
    prod.check_shared(True)
    # Commit both current pointers before unlinking either pending checkpoint.
    write(prod.current, json_bytes({"revision": meta["revision"]}), 0o600)
    if staging:
      write(staging.current, json_bytes({"revision": meta["revision"]}), 0o600)
    prod.pending.unlink()
    engine.sync_directory(prod.root)
    if staging:
      staging.pending.unlink()
      engine.sync_directory(staging.root)
  except BaseException:
    if os.path.lexists(prod.pending) or (staging and os.path.lexists(staging.pending)):
      recover_nginx_migration(prod_root, staging_root if staging_included else None,
                              validate=validate, dump=dump, write=write)
    raise
  return plan


def recover_nginx_migration(prod_root, staging_root, validate=validate_nginx_candidate,
                            dump=nginx_dump, write=write_atomic):
  prod = NginxRevisions(prod_root, scope="nginx-production", validate=validate, dump=dump, write=write)
  record = migration_checkpoint(prod_root, staging_root, "nginx")
  require(record is not None, "No pending nginx migration")
  staging_included = record["stagingIncluded"]
  staging = (NginxRevisions(staging_root, scope="nginx-staging", validate=validate, dump=dump, write=write)
             if staging_included else None)
  previous, target = record["previous"], record["target"]
  require(prod.active() in (previous, target), "Unexpected production nginx active revision")
  if staging:
    require(staging.active() in (None, target), "Unexpected staging nginx active revision")
  _, before = prod.stored(previous)
  target_meta, after = prod.stored(target)
  require(prod.is_legacy_combined(previous) and NGINX_STAGING_SOURCE in after,
          "Invalid nginx migration revisions")
  if staging:
    require(staging.stored(target)[0] == target_meta, "Conflicting staging nginx revision identity")
  else:
    require(not os.path.lexists(Path(NGINX_STAGING_TARGET)), "Unexpected staging nginx migration recovery drift")
  _, prod_target, prod_mode = prod.targets[0]
  require(os.path.lexists(prod_target), "Missing production nginx migration target")
  actual = read_protected(prod_target, prod_mode)
  require(actual in (before[NGINX_SOURCE], after[NGINX_SOURCE]), "Unexpected nginx migration recovery drift")
  if staging:
    _, staging_target, staging_mode = staging.targets[0]
    if os.path.lexists(staging_target):
      actual = read_protected(staging_target, staging_mode)
      require(actual == after[NGINX_STAGING_SOURCE], "Unexpected staging nginx migration recovery drift")
  validate(before, "nginx")
  if staging:
    if os.path.lexists(staging_target):
      staging_target.unlink()
      engine.sync_directory(staging_target.parent)
    staging.current.unlink(missing_ok=True)
    engine.sync_directory(staging.root)
  write(prod_target, before[NGINX_SOURCE], prod_mode)
  prod.require_clean(before)
  prod.check_shared(True, NGINX_HOSTS)
  write(prod.current, json_bytes({"revision": previous}), 0o600)
  prod.pending.unlink(missing_ok=True)
  engine.sync_directory(prod.root)
  if staging:
    staging.pending.unlink(missing_ok=True)
    engine.sync_directory(staging.root)
  return {"scope": "nginx", "action": "migrate", "revision": previous, "status": "recovered", "nginxReloadRequired": True}


def migrate_prometheus(prod_root, staging_root, meta, data, entries, check,
                       validate=validate_prometheus_candidate, live=validate_prometheus_live, write=write_atomic):
  require(PROMETHEUS_STAGING_SCRAPE in entries, "Target revision predates split Prometheus support")
  prod = PrometheusRevisions(prod_root, validate=validate, live=live, write=write, scope="prometheus-production")
  staging_included = staging_root is not None and Path(staging_root).exists()
  staging = (PrometheusRevisions(staging_root, validate=validate, live=live, write=write, scope="prometheus-staging")
             if staging_included else None)
  require(not os.path.lexists(prod.pending) and not prod.peer_pending()
          and (not staging or not os.path.lexists(staging.pending)),
          "Interrupted Prometheus operation; use recover")
  previous = prod.active()
  require(previous is not None and prod.is_legacy_combined(previous),
          "No active legacy combined prometheus revision to migrate")
  legacy_scrape = Path(PROMETHEUS_SCRAPE_TARGET)
  prod_scrape = Path(PROMETHEUS_PROD_SCRAPE_TARGET)
  staging_scrape = Path(PROMETHEUS_STAGING_SCRAPE_TARGET)
  rule_target = Path(PROMETHEUS_RULE_TARGET)
  require(not os.path.lexists(prod_scrape) and not os.path.lexists(staging_scrape),
          "Existing unmanaged split Prometheus scrape files")
  if staging:
    require(staging.active() is None, "Staging prometheus is already split")
  before = prod.entries(previous)
  prod.clean(before, [(PROMETHEUS_SCRAPE, legacy_scrape, 0o644), (PROMETHEUS_RULE, rule_target, 0o644)])
  live()
  validate(entries, "prometheus-migrate" if staging else "prometheus-migrate-production")
  changed = [str(legacy_scrape), str(prod_scrape), str(staging_scrape), str(rule_target)] if staging else [str(legacy_scrape), str(prod_scrape), str(rule_target)]
  plan = {
    "scope": "prometheus", "action": "migrate", "before": previous,
    "revision": meta["revision"], "sha256": meta["sha256"],
    "stagingIncluded": staging_included, "changed": changed,
    "prometheusReloadRequired": True, "status": "planned" if check else "migrated",
  }
  if check:
    return plan
  prod.save(meta, data)
  if staging:
    staging.save(meta, data)
  pending_payload = json_bytes({"previous": previous, "target": meta["revision"],
                                "migration": "prometheus", "stagingIncluded": staging_included})
  write(prod.pending, pending_payload, 0o600)
  if staging:
    write(staging.pending, pending_payload, 0o600)
  try:
    write(prod_scrape, entries[PROMETHEUS_PROD_SCRAPE], 0o644)
    if staging:
      write(staging_scrape, entries[PROMETHEUS_STAGING_SCRAPE], 0o644)
    write(rule_target, entries[PROMETHEUS_RULE], 0o644)
    if os.path.lexists(legacy_scrape):
      legacy_scrape.unlink()
      engine.sync_directory(legacy_scrape.parent)
    prod.clean(entries)
    if staging:
      staging.clean(entries)
    live()
    # Commit both current pointers before unlinking either pending checkpoint.
    write(prod.current, json_bytes({"revision": meta["revision"]}), 0o600)
    if staging:
      write(staging.current, json_bytes({"revision": meta["revision"]}), 0o600)
    prod.pending.unlink()
    engine.sync_directory(prod.root)
    if staging:
      staging.pending.unlink()
      engine.sync_directory(staging.root)
  except BaseException:
    if os.path.lexists(prod.pending) or (staging and os.path.lexists(staging.pending)):
      recover_prometheus_migration(prod_root, staging_root if staging_included else None,
                                   validate=validate, live=live, write=write)
    raise
  return plan


def recover_prometheus_migration(prod_root, staging_root, validate=validate_prometheus_candidate,
                                 live=validate_prometheus_live, write=write_atomic):
  prod = PrometheusRevisions(prod_root, validate=validate, live=live, write=write, scope="prometheus-production")
  record = migration_checkpoint(prod_root, staging_root, "prometheus")
  require(record is not None, "No pending Prometheus migration")
  staging_included = record["stagingIncluded"]
  staging = (PrometheusRevisions(staging_root, validate=validate, live=live, write=write, scope="prometheus-staging")
             if staging_included else None)
  previous, target = record["previous"], record["target"]
  require(prod.active() in (previous, target), "Unexpected production prometheus active revision")
  if staging:
    require(staging.active() in (None, target), "Unexpected staging prometheus active revision")
  before = prod.entries(previous)
  target_meta, after = prod.stored(target)
  require(prod.is_legacy_combined(previous) and PROMETHEUS_STAGING_SCRAPE in after,
          "Invalid Prometheus migration revisions")
  if staging:
    require(staging.stored(target)[0] == target_meta, "Conflicting staging Prometheus revision identity")
  legacy_scrape = Path(PROMETHEUS_SCRAPE_TARGET)
  prod_scrape = Path(PROMETHEUS_PROD_SCRAPE_TARGET)
  staging_scrape = Path(PROMETHEUS_STAGING_SCRAPE_TARGET)
  rule_target = Path(PROMETHEUS_RULE_TARGET)
  require(os.path.lexists(legacy_scrape) or os.path.lexists(prod_scrape), "Missing production Prometheus migration target")
  require(os.path.lexists(rule_target), "Missing Prometheus migration rules")
  if not staging:
    require(not os.path.lexists(staging_scrape), "Unexpected staging Prometheus migration recovery drift")
  checks = [
    (legacy_scrape, (before[PROMETHEUS_SCRAPE],)),
    (prod_scrape, (after[PROMETHEUS_PROD_SCRAPE],)),
    (rule_target, (before[PROMETHEUS_RULE], after[PROMETHEUS_RULE])),
  ]
  if staging:
    checks.append((staging_scrape, (after[PROMETHEUS_STAGING_SCRAPE],)))
  for path, allowed in checks:
    if os.path.lexists(path):
      require(read_protected(path, 0o644) in allowed, "Unexpected Prometheus migration recovery drift")
  validate(before, "prometheus")
  write(legacy_scrape, before[PROMETHEUS_SCRAPE], 0o644)
  write(rule_target, before[PROMETHEUS_RULE], 0o644)
  for path in ((prod_scrape, staging_scrape) if staging else (prod_scrape,)):
    if os.path.lexists(path):
      path.unlink()
      engine.sync_directory(path.parent)
  prod.clean(before, [(PROMETHEUS_SCRAPE, legacy_scrape, 0o644), (PROMETHEUS_RULE, rule_target, 0o644)])
  live()
  write(prod.current, json_bytes({"revision": previous}), 0o600)
  if staging:
    staging.current.unlink(missing_ok=True)
    engine.sync_directory(staging.root)
  prod.pending.unlink(missing_ok=True)
  engine.sync_directory(prod.root)
  if staging:
    staging.pending.unlink(missing_ok=True)
    engine.sync_directory(staging.root)
  return {"scope": "prometheus", "action": "migrate", "revision": previous, "status": "recovered", "prometheusReloadRequired": True}


@contextlib.contextmanager
def shared_config_lock(path):
  engine.protected_dir(path.parent)
  fd = os.open(path, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
  try:
    info = os.fstat(fd)
    require(stat.S_ISREG(info.st_mode) and info.st_uid == 0 and info.st_gid == 0
            and stat.S_IMODE(info.st_mode) == 0o600 and info.st_nlink == 1, "Untrusted shared config lock")
    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    yield
  finally:
    os.close(fd)


def prometheus_lock():
  return shared_config_lock(PROMETHEUS_LOCK)


@contextlib.contextmanager
def existing_status_lock(path):
  # Inspect without materializing a missing lock. If a first writer creates
  # the lock during the observation, discard the potentially inconsistent result.
  engine.protected_dir(path.parent)
  try:
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
  except FileNotFoundError:
    yield
    require(not os.path.lexists(path), "Infrastructure operation started during status; retry")
    return
  try:
    info = os.fstat(fd)
    require(stat.S_ISREG(info.st_mode) and info.st_uid == 0 and info.st_gid == 0
            and stat.S_IMODE(info.st_mode) == 0o600 and info.st_nlink == 1, "Untrusted infra status lock")
    fcntl.flock(fd, fcntl.LOCK_SH | fcntl.LOCK_NB)
    yield
  finally:
    os.close(fd)


@contextlib.contextmanager
def status_locks(scope):
  with contextlib.ExitStack() as stack:
    stack.enter_context(existing_status_lock(INFRA_LOCK))
    if scope.startswith("prometheus-"):
      stack.enter_context(existing_status_lock(PROMETHEUS_LOCK))
    if scope in ALLOY_SCOPES:
      stack.enter_context(existing_status_lock(ALLOY_LOCK))
    yield


@contextlib.contextmanager
def operation_locks(scope, mutation, recovery=False):
  engine.protected_dir(INFRA_LOCK.parent)
  fd = os.open(INFRA_LOCK, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
  try:
    info = os.fstat(fd)
    require(stat.S_ISREG(info.st_mode) and info.st_uid == 0 and info.st_gid == 0
            and stat.S_IMODE(info.st_mode) == 0o600 and info.st_nlink == 1, "Untrusted infra lock")
    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    with contextlib.ExitStack() as stack:
      if scope in ALLOY_SCOPES:
        stack.enter_context(shared_config_lock(ALLOY_LOCK))
        yield
        return
      nginx_recovery = (migration_checkpoint(PFC_ROOT / "production/infra/nginx",
                                             PFC_ROOT / "staging/infra/nginx", "nginx")
                        if recovery and scope in ("nginx-production", "nginx-staging") else None)
      nginx_migration = scope == "nginx-migrate" or nginx_recovery is not None
      staging_selected = (nginx_recovery["stagingIncluded"] if nginx_recovery else
                          nginx_migration_selection() if scope == "nginx-migrate" else
                          has_staging_evidence() if scope == "prometheus-migrate" else None)
      if scope in ("prometheus-production", "prometheus-staging", "prometheus-migrate", "backup-monitoring"):
        stack.enter_context(prometheus_lock())
        yield staging_selected
        return
      envs = (("staging", "production") if nginx_migration or scope in ("operator", "backup") else
              ("production",) if scope == "nginx-production" else
              ("staging",) if scope == "nginx-staging" else (scope,))
      for env in envs:
        root = PFC_ROOT / env
        if not root.exists():
          continue
        initialized_db = (root / "db").exists()
        app = root / "apps/web"
        if scope == "operator" and not initialized_db and not any(
            os.path.lexists(app / name) for name in ("current", ".deploy.lock", ".deploy-pending.json")):
          continue  # Do not initialize untouched peer-environment operation state.
        if initialized_db:
          stack.enter_context(commands.lock("pfc_staging" if env == "staging" else "pfc_prod", allow_infra_pending=True))
        if nginx_migration and env == "staging" and not staging_selected:
          continue  # No installed web component; do not acquire or create its deployment lock.
        deployment = engine.Deployment(env, "web", root=PFC_ROOT)
        stack.enter_context(deployment.lock(allow_infra_pending=True))
        if mutation:
          require(not os.path.lexists(deployment.pending), "Interrupted application activation; recover first")
      if scope == "nginx-migrate":
        require(nginx_migration_selection() == staging_selected, "Staging installation evidence changed; re-plan")
      yield staging_selected
  finally:
    os.close(fd)


def verify_infra_host(scope, action):
  # Maintenance must remain possible when the existing runtime or operator engine
  # is outdated. The old trusted engine lacks verify_platform; keep this narrow
  # bridge for adopting the new operator revision without downgrading Node.
  host = socket.gethostname()
  if scope in ALLOY_SCOPES:
    require(host == ALLOY_HOST, "Unexpected Alloy target host")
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
  parser.add_argument("action", choices=["install", "status", "rollback", "recover", "disable", "migrate", "activate"])
  parser.add_argument("--environment", choices=["staging", "production"])
  parser.add_argument("--scope", choices=["operator", "nginx", "backup", "prometheus", "backup-monitoring", "alloy", *ALLOY_SCOPES])
  parser.add_argument("--revision")
  parser.add_argument("--sha256")
  parser.add_argument("--check", action="store_true")
  args = parser.parse_args()

  if args.action == "migrate":
    require(args.scope in ("nginx", "prometheus") and args.environment is None and args.revision is None,
            "Migrate requires --scope=nginx|prometheus without --environment or --revision")
    require(args.sha256 and engine.DIGEST.fullmatch(args.sha256),
            "Use exact approved SHA-256 from Work delivery; receipt alone is not trust")
    selected = f"{args.scope}-migrate"
    verify_infra_host(selected, "migrate")
    with contextlib.ExitStack() as stack:
      if args.check:
        staging_evidence = nginx_migration_selection() if args.scope == "nginx" else has_staging_evidence()
      else:
        staging_evidence = stack.enter_context(operation_locks(selected, True))
      with commands.delivery("infra") as (meta, archive):
        require(meta["sha256"] == args.sha256, "Receipt differs from approved archive digest")
        data = archive.read(MAX_ARCHIVE + 1)
      entries = parse_bundle(data, meta)
      if args.scope == "nginx":
        require(nginx_migration_selection() == staging_evidence, "Staging installation evidence changed; re-plan")
        staging_dir = PFC_ROOT / "staging/infra/nginx"
        if staging_evidence:
          engine.protected_dir(staging_dir / "revisions")
        result = migrate_nginx(PFC_ROOT / "production/infra/nginx",
                               staging_dir if staging_evidence else None, meta, data, entries, args.check)
      else:
        staging_dir = PFC_ROOT / "staging/infra/prometheus"
        if staging_evidence:
          engine.protected_dir(staging_dir / "revisions")
        require(has_staging_evidence() == staging_evidence, "Staging installation evidence changed; re-plan")
        result = migrate_prometheus(PFC_ROOT / "production/infra/prometheus",
                                    staging_dir if staging_evidence else None, meta, data, entries, args.check)
    print(json.dumps(result, sort_keys=True))
    return 0

  if args.scope in ALLOY_SCOPES:
    require(args.environment is None, "Alloy scope alias does not accept --environment")
    selected = args.scope
  elif args.scope in ("nginx", "prometheus", "alloy"):
    require(args.environment in ("staging", "production"),
            f"--scope={args.scope} requires explicit --environment=staging|production")
    selected = f"{args.scope}-{args.environment}"
  elif args.scope in ("operator", "backup", "backup-monitoring"):
    require(args.environment is None, f"--scope={args.scope} does not accept --environment")
    selected = args.scope
  else:
    require(args.environment in ("staging", "production"), "Specify --environment or --scope")
    selected = args.environment

  require(args.action != "activate" or selected in ALLOY_SCOPES, "Activate requires an Alloy scope")
  require(args.action != "disable" or selected in ("nginx-production", "nginx-staging", "prometheus-production", "prometheus-staging", "backup-monitoring", *ALLOY_SCOPES),
          "Disable requires a removable scope")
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
  root = (PFC_ROOT / selected.removeprefix("alloy-") / "infra/alloy" if selected in ALLOY_SCOPES else
          LIB / "infra-operator" if selected == "operator" else
          PFC_ROOT / "production/infra" / selected if selected in ("backup", "backup-monitoring") else
          PFC_ROOT / args.environment / "infra" / args.scope if args.scope in ("nginx", "prometheus") else
          PFC_ROOT / selected / "infra")
  split_status = args.action == "status" and args.scope in ("nginx", "prometheus")
  read_only = split_status or (selected in ALLOY_SCOPES and (args.action == "status" or args.check))
  locks = status_locks(selected) if read_only else operation_locks(selected, args.action != "status", recovery=args.action == "recover")
  with locks:
    revisions = (AlloyRevisions(root, selected) if selected in ALLOY_SCOPES else
                 NginxRevisions(root, scope=selected, allow_absent=split_status) if args.scope == "nginx" else
                 BackupRevisions(root) if selected == "backup" else
                 PrometheusRevisions(root, scope=selected, allow_absent=split_status) if args.scope == "prometheus" else
                 BackupMonitoringRevisions(root) if selected == "backup-monitoring" else Revisions(selected, root))
    if args.action == "status":
      result = revisions.status()
    elif args.action == "activate":
      result = revisions.activate()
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
