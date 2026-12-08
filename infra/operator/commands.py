#!/usr/bin/python3 -I
"""Installed PFC operator interface. Uploaded JavaScript always runs unprivileged."""
import argparse
import base64
import contextlib
import fcntl
import getpass
import hashlib
import hmac
import json
import os
from pathlib import Path
import pwd
import re
import secrets
import socket
import stat
import subprocess
import sys
import tempfile
from urllib.parse import quote

# Only the installed, administrator-owned release implementation is imported.
sys.path.insert(0, str(Path(__file__).resolve().parent))
import release as engine

ROOT = Path("/srv/pfc")
LIB = Path("/usr/local/libexec/pfc")
DBS = {"pfc_staging": "staging", "pfc_prod": "production"}
ARTIFACTS = {"web": "web-standalone.tar.gz", "db-toolkit": "db-toolkit.tar.gz", "infra": "infra.tar.gz"}
ENV = {"PATH": "/usr/bin:/bin", "LANG": "C.UTF-8"}


def require(condition, message):
  engine.require(condition, message)


def run(args, **kwargs):
  return subprocess.run(args, env=ENV, check=True, text=True, **kwargs)


def admin(db, port, sql, capture=False):
  return run(["/usr/sbin/runuser", "-u", "postgres", "--", "/usr/bin/psql",
              "-X", "-w", "-h", "/var/run/postgresql", "-p", str(port),
              "-U", "postgres", "-d", db, "-v", "ON_ERROR_STOP=1", "-Atq"],
             input=sql, capture_output=capture).stdout


def approve(message, token):
  require(sys.stdin.isatty(), "Interactive approval required")
  require(input(f"{message} Type {token}: ") == token, "Approval declined")


def secret(role):
  require(sys.stdin.isatty(), "Interactive password entry required")
  value = getpass.getpass(f"Password for {role} (at least 16 printable ASCII characters): ")
  require(len(value) >= 16 and all(32 <= ord(c) <= 126 for c in value),
          "Password must have at least 16 printable ASCII characters")
  return value


def verifier(password):
  salt = secrets.token_bytes(16)
  salted = hashlib.pbkdf2_hmac("sha256", password.encode("ascii"), salt, 4096)
  client = hmac.digest(salted, b"Client Key", "sha256")
  stored = hashlib.sha256(client).digest()
  server = hmac.digest(salted, b"Server Key", "sha256")
  b64 = lambda value: base64.b64encode(value).decode("ascii")
  return f"SCRAM-SHA-256$4096:{b64(salt)}${b64(stored)}:{b64(server)}"


def private_write(path, contents, uid=0, gid=0, replace=False):
  with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as file:
    tmp = Path(file.name)
    try:
      os.fchmod(file.fileno(), 0o600)
      os.fchown(file.fileno(), uid, gid)
      file.write(contents.encode())
      file.flush()
      os.fsync(file.fileno())
      if replace:
        os.replace(tmp, path)
      else:
        os.link(tmp, path)
    finally:
      tmp.unlink(missing_ok=True)


def managed_config(path, uid=0):
  info = path.lstat()
  require(stat.S_ISREG(info.st_mode) and info.st_uid == uid
          and stat.S_IMODE(info.st_mode) == 0o600 and info.st_nlink == 1,
          "Untrusted managed configuration")
  return path.read_text()


def paths(db):
  env = DBS[db]
  root = ROOT / env / "db"
  engine.protected_dir(root)
  account = pwd.getpwnam("pfc-db-" + env)
  info = (root / "config").lstat()
  require(stat.S_ISDIR(info.st_mode) and info.st_uid == 0 and info.st_gid == account.pw_gid
          and stat.S_IMODE(info.st_mode) == 0o710, "Untrusted database configuration directory")
  for name in ("backups", "content"):
    info = (root / name).lstat()
    require(stat.S_ISDIR(info.st_mode) and info.st_uid == account.pw_uid
            and stat.S_IMODE(info.st_mode) == 0o700, "Untrusted private database directory")
  return root, account


@contextlib.contextmanager
def lock(db, allow_infra_pending=False):
  root, _ = paths(db)
  fd = os.open(root / ".operator.lock", os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
  try:
    info = os.fstat(fd)
    require(stat.S_ISREG(info.st_mode) and info.st_uid == 0
            and stat.S_IMODE(info.st_mode) == 0o600, "Untrusted operation lock")
    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    if not allow_infra_pending:
      require(not os.path.lexists(root.parent / "infra/pending.json")
              and not os.path.lexists(LIB / "infra-operator/pending.json"),
              "Interrupted infra operation; recover before database operations")
    yield
  finally:
    os.close(fd)


def shell_db(script, db, port, *flags):
  run(["/bin/bash", str(LIB / (script + ".sh")), "--host=" + socket.gethostname(),
       "--db=" + db, "--port=" + str(port), *flags])


def role_guard(db):
  # Only the cluster policy can change foreign database CONNECT grants.
  return f"""
DO $$ BEGIN
  IF current_user <> 'postgres' OR inet_server_addr() IS NOT NULL
     OR pg_is_in_recovery() OR
     (SELECT count(*) FROM pg_roles WHERE rolname IN ('{db}_migrate','{db}_runtime')
       AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole
       AND NOT rolreplication AND NOT rolbypassrls) <> 2
     OR EXISTS (SELECT 1 FROM pg_auth_members m JOIN pg_roles r
       ON r.oid IN (m.member,m.roleid) WHERE r.rolname IN ('{db}_migrate','{db}_runtime'))
     OR EXISTS (SELECT 1 FROM pg_roles r CROSS JOIN pg_database d
       WHERE r.rolname IN ('{db}_migrate','{db}_runtime') AND d.datallowconn
       AND has_database_privilege(r.oid,d.oid,'CONNECT') <> (d.datname = '{db}'))
     OR NOT EXISTS (SELECT 1 FROM pg_database d JOIN pg_roles r ON r.oid=d.datdba
       WHERE d.datname='{db}' AND r.rolname='{db}_migrate')
  THEN RAISE EXCEPTION 'PFC ownership or shared CONNECT policy not satisfied'; END IF;
END $$;
"""


def create(db, port, check):
  root, account = paths(db)
  shell_db("provision", db, port, "--check")
  # A new role inherits PUBLIC CONNECT on any database unless cluster policy revoked it.
  public = admin("postgres", port, """
SELECT count(*) FROM pg_database d,
  LATERAL aclexplode(coalesce(d.datacl, acldefault('d', d.datdba))) a
WHERE d.datallowconn AND a.grantee=0 AND a.privilege_type='CONNECT';
""", capture=True)
  require(public.strip() == "0", "Shared cluster still grants PUBLIC CONNECT; ask its administrator")
  config = root / "config" / "migrate.env"
  web = ROOT / DBS[db] / "shared/config/web.env"
  engine.protected_dir(web.parent)
  original = managed_config(web)
  require(not os.path.lexists(config) and not re.search(r"(?m)^\s*DATABASE_URL\s*=", original),
          "Existing credentials; no overwrite or adoption")
  if check:
    return
  migration = secret(db + "_migrate")
  runtime = secret(db + "_runtime")
  require(migration != runtime, "Migration and runtime passwords must differ")
  shell_db("provision", db, port)
  admin("postgres", port, role_guard(db))
  def url(role, password):
    return f"postgresql://{role}:{quote(password, safe='')}@127.0.0.1:{port}/{db}"
  private_write(config, "DATABASE_URL=" + url(db + "_migrate", migration) + "\n",
                account.pw_uid, account.pw_gid)
  private_write(web, original.rstrip("\n") + "\nDATABASE_URL=" + url(db + "_runtime", runtime) + "\n",
                replace=True)
  admin("postgres", port, "BEGIN;\n" + role_guard(db) +
        f"ALTER ROLE {db}_migrate LOGIN PASSWORD '{verifier(migration)}';\n"
        f"ALTER ROLE {db}_runtime LOGIN PASSWORD '{verifier(runtime)}';\nCOMMIT;")
  for role, password in ((db + "_migrate", migration), (db + "_runtime", runtime)):
    result = subprocess.run(["/usr/sbin/runuser", "-u", account.pw_name, "--",
                             "/usr/bin/psql", "-X", "-w", "-h", "127.0.0.1", "-p",
                             str(port), "-U", role, "-d", db, "-Atc",
                             "SELECT current_database(), current_user"],
                            env={**ENV, "PGPASSWORD": password, "PGCONNECT_TIMEOUT": "5"},
                            capture_output=True, text=True, check=True)
    require(result.stdout.strip() == db + "|" + role, "Login verification failed")
  print(f"Created {db}; both logins and managed credentials verified.")


def drop(db, port, check):
  require(db == "pfc_staging", "Only pristine staging can be dropped")
  root, account = paths(db)
  deployment = engine.Deployment(DBS[db], "web")
  require(deployment.service_state()["ActiveState"] == "inactive", "Stop staging before reset")
  shell_db("drop", db, port, "--check")
  if check:
    return
  approve("Drop pristine staging database and both roles?", db)
  config = root / "config" / "migrate.env"
  web = deployment.config
  engine.protected_dir(web.parent)
  original = managed_config(web)
  if os.path.lexists(config):
    managed_config(config, account.pw_uid)
  # Disable credentials only after the pristine check and explicit destructive approval.
  admin("postgres", port, "BEGIN;\n" + role_guard(db) + f"""
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname='{db}'
     OR usename IN ('{db}_migrate','{db}_runtime'))
  THEN RAISE EXCEPTION 'Active connections prevent reset'; END IF;
END $$;
ALTER ROLE {db}_migrate NOLOGIN PASSWORD NULL;
ALTER ROLE {db}_runtime NOLOGIN PASSWORD NULL;
COMMIT;
""")
  shell_db("drop", db, port, "--confirm=" + db)
  config.unlink(missing_ok=True)
  private_write(web, "\n".join(line for line in original.splitlines()
                                if not re.match(r"^\s*DATABASE_URL\s*=", line)) + "\n",
                replace=True)
  print("Staging reset; managed credentials removed.")


def open_owned(directory_fd, name, uid, limit):
  fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory_fd)
  try:
    info = os.fstat(fd)
    require(stat.S_ISREG(info.st_mode) and info.st_uid == uid and info.st_nlink == 1
            and 0 < info.st_size <= limit and not info.st_mode & 0o022, "Invalid delivered file")
    return os.fdopen(fd, "rb")
  except BaseException:
    os.close(fd)
    raise


@contextlib.contextmanager
def delivery(kind, selected=None, revision=None):
  user = pwd.getpwnam(os.environ.get("SUDO_USER", "root"))
  require(user.pw_uid != 0 and str(user.pw_uid) == os.environ.get("SUDO_UID"),
          "Run with sudo from the delivery account")
  home = os.open(user.pw_dir, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
  candidates = []
  try:
    require(os.fstat(home).st_uid == user.pw_uid, "Untrusted delivery home")
    for name in os.listdir(home):
      if not re.fullmatch(r"pfc-delivery\.[A-Za-z0-9]{6}", name):
        continue
      try:
        directory = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=home)
      except OSError:
        continue
      try:
        info = os.fstat(directory)
        if info.st_uid != user.pw_uid or stat.S_IMODE(info.st_mode) != 0o700:
          continue
        try:
          with open_owned(directory, "delivery.json", user.pw_uid, 4096) as file:
            meta = json.load(file)
        except FileNotFoundError:
          continue  # Upload has not been published.
        require(isinstance(meta, dict) and set(meta) == {"kind", "release", "revision", "sha256"}
                and meta["kind"] in ARTIFACTS and isinstance(meta["sha256"], str)
                and engine.DIGEST.fullmatch(meta["sha256"]), "Invalid delivery receipt")
        engine.identity(meta["kind"], meta["release"], meta["revision"])
        if meta["kind"] != kind or (selected and meta["release"] != selected) or (
            revision and meta["revision"] != revision):
          continue
        candidates.append((meta["release"], name, meta))
      finally:
        os.close(directory)
    require(candidates, f"No published {kind} delivery matches; run pnpm deliver first")
    candidates.sort(reverse=True)
    release, name, meta = candidates[0]
    require(all(other == meta for key, _, other in candidates if key == release),
            "Conflicting delivery receipts")
    directory = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=home)
    try:
      info = os.fstat(directory)
      require(info.st_uid == user.pw_uid and stat.S_IMODE(info.st_mode) == 0o700,
              "Invalid delivery directory")
      with open_owned(directory, ARTIFACTS[kind], user.pw_uid, engine.MAX_ARCHIVE) as archive:
        yield meta, archive
    finally:
      os.close(directory)
  finally:
    os.close(home)



CONTENT_LIMIT = 8 * 1024 * 1024


def valid_package(name):
  return isinstance(name, str) and len(name) <= 64 and re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", name)


@contextlib.contextmanager
def content_receipts(package, digest=None):
  """Keep private delivery directories anchored by fd; never follow uploaded links."""
  user = pwd.getpwnam(os.environ.get("SUDO_USER", "root"))
  require(user.pw_uid != 0 and str(user.pw_uid) == os.environ.get("SUDO_UID"),
          "Run with sudo from the delivery account")
  home = os.open(user.pw_dir, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
  try:
    require(os.fstat(home).st_uid == user.pw_uid, "Untrusted delivery home")
    with contextlib.ExitStack() as stack:
      matches = []
      for name in sorted(os.listdir(home)):
        if not re.fullmatch(r"pfc-content\.[A-Za-z0-9]{6}", name):
          continue
        try:
          directory = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=home)
        except OSError:
          continue
        stack.callback(os.close, directory)
        info = os.fstat(directory)
        if info.st_uid != user.pw_uid or stat.S_IMODE(info.st_mode) != 0o700:
          continue
        try:
          with open_owned(directory, "delivery.json", user.pw_uid, 4096) as file:
            meta = json.loads(file.read(4097))
        except FileNotFoundError:
          continue
        require(isinstance(meta, dict) and set(meta) == {"kind", "package", "sha256"}
                and meta["kind"] == "content" and valid_package(meta["package"])
                and isinstance(meta["sha256"], str) and engine.DIGEST.fullmatch(meta["sha256"]),
                "Invalid content delivery receipt")
        if meta["package"] != package or (digest and meta["sha256"] != digest):
          continue
        fcntl.flock(directory, fcntl.LOCK_EX | fcntl.LOCK_NB)
        matches.append((name, directory, meta))
      yield user, home, matches
  finally:
    os.close(home)


def remove_content_delivery(package, digest):
  with content_receipts(package, digest) as (user, home, matches):
    if not matches:
      print(json.dumps({"package": package, "removed": 0}))
      return
    for name, directory, meta in matches:
      require(set(os.listdir(directory)) == {"delivery.json", "content.json"},
              "Unexpected content delivery files; refusing automatic removal")
      with open_owned(directory, "content.json", user.pw_uid, CONTENT_LIMIT):
        pass
      print(json.dumps(meta), flush=True)
    approve("Remove these uploaded content files (not database records)?", package)
    for name, directory, _ in matches:
      info = os.stat(name, dir_fd=home, follow_symlinks=False)
      require((info.st_dev, info.st_ino) == (os.fstat(directory).st_dev, os.fstat(directory).st_ino),
              "Content delivery directory changed")
      os.unlink("delivery.json", dir_fd=directory)
      os.unlink("content.json", dir_fd=directory)
      os.rmdir(name, dir_fd=home)
    print(json.dumps({"package": package, "removed": len(matches)}))


@contextlib.contextmanager
def staged_content(db, package, digest):
  with content_receipts(package, digest) as (user, _, matches):
    require(matches, "No published content delivery matches; run pnpm deliver:content first")
    require(len({meta["sha256"] for _, _, meta in matches}) == 1,
            "Multiple content versions; specify --sha256 or remove the old delivery")
    _, directory, meta = matches[0]
    with open_owned(directory, "content.json", user.pw_uid, CONTENT_LIMIT) as file:
      data = file.read(CONTENT_LIMIT + 1)
    require(len(data) <= CONTENT_LIMIT and hashlib.sha256(data).hexdigest() == meta["sha256"],
            "Content delivery checksum mismatch")
    envelope = json.loads(data)
    require(isinstance(envelope, dict) and set(envelope) == {"manifest", "data"}
            and isinstance(envelope["manifest"], dict) and envelope["manifest"].get("id") == package,
            "Content package identity mismatch")
    print(json.dumps(meta), flush=True)
    root, account = paths(db)
    # The parent is root-controlled; only the isolated DB account can read
    # the temporary package. The existing toolkit validates the full schema.
    with tempfile.TemporaryDirectory(prefix=".content-", dir=root) as temp:
      private = Path(temp)
      destination = private / package
      destination.mkdir(mode=0o700)
      for filename, value in (("manifest.json", envelope["manifest"]), ("data.json", envelope["data"])):
        private_write(destination / filename, json.dumps(value, ensure_ascii=True),
                      account.pw_uid, account.pw_gid)
      os.chown(destination, account.pw_uid, account.pw_gid)
      os.chown(private, account.pw_uid, account.pw_gid)
      yield private, destination


def toolkit(db, meta, archive):
  root, _ = paths(db)
  releases = root / "releases"
  engine.protected_dir(releases)
  target = releases / meta["release"]
  with tempfile.TemporaryDirectory(dir=releases) as temp:
    temp = Path(temp)
    source = temp / "artifact.tar.gz"
    digest = hashlib.sha256()
    total = 0
    with source.open("xb") as out:
      while chunk := archive.read(1024 * 1024):
        total += len(chunk)
        require(total <= engine.MAX_ARCHIVE, "Archive too large")
        digest.update(chunk)
        out.write(chunk)
    require(digest.hexdigest() == meta["sha256"], "Toolkit checksum mismatch")
    if os.path.lexists(target):
      engine.protected_dir(target)
      require(json.loads((target / ".pfc-install.json").read_text()) == meta,
              "Existing toolkit differs")
      return target
    payload = temp / "payload"
    payload.mkdir()
    engine.extract_archive(source, payload)
    identity = payload / "packages/db/db-release.json"
    entry = payload / "packages/db/scripts/server-db.ts"
    require(engine.regular(identity) and engine.regular(entry), "Invalid DB toolkit")
    require(json.loads(identity.read_text()) == {k: meta[k] for k in ("kind", "release", "revision")},
            "Toolkit identity mismatch")
    (payload / ".pfc-install.json").write_text(json.dumps(meta))
    (payload / ".pfc-install.json").chmod(0o444)
    for directory, _, _ in os.walk(payload, topdown=False):
      Path(directory).chmod(0o555)
    payload.rename(target)
    engine.sync_directory(releases)
  return target


def db_cli(db, port, meta, payload, command, *flags):
  root, account = paths(db)
  args = [] if command == "seed-list" else [
    "--host=" + socket.gethostname(), "--environment=" + DBS[db], "--db=" + db,
    "--port=" + str(port), "--release=" + meta["release"], "--revision=" + meta["revision"],
    "--config=" + str(root / "config/migrate.env"), "--backup-dir=" + str(root / "backups"),
    *flags,
  ]
  output = run(["/usr/sbin/runuser", "-u", account.pw_name, "--", "/usr/bin/env", "-i",
                "PATH=/usr/bin:/bin", "/usr/bin/node",
                str(payload / "packages/db/scripts/server-db.ts"), command, *args],
               stdout=subprocess.PIPE, cwd=payload).stdout
  result = json.loads(output)
  print(json.dumps(result, indent=2), flush=True)
  return result


def migrate(db, port, meta, payload, check):
  plan = db_cli(db, port, meta, payload, "plan")
  if check:
    return plan
  if plan["status"]["pending"]:
    require(engine.Deployment(DBS[db], "web").service_state()["ActiveState"] == "inactive",
            "Stop the application before migrations")
    approve("Apply the displayed migration plan?", db)
    flag = "--confirm=" + plan["confirmation"]
    if plan["backupRequired"]:
      db_cli(db, port, meta, payload, "backup", flag)
    db_cli(db, port, meta, payload, "migrate", flag)
    db_cli(db, port, meta, payload, "runtime-grant", "--confirm=" + db)
  else:
    # Also supports retry after a successful migration but failed grant.
    try:
      db_cli(db, port, meta, payload, "runtime-check")
    except subprocess.CalledProcessError:
      approve("Apply the fixed runtime privilege contract?", db)
      db_cli(db, port, meta, payload, "runtime-grant", "--confirm=" + db)
  return db_cli(db, port, meta, payload, "runtime-check")


def deploy(db, port, release, check):
  deployer = engine.Deployment(DBS[db], "web")
  with delivery("web", release) as (meta, archive):
    print(json.dumps(meta), flush=True)
    with delivery("db-toolkit", revision=meta["revision"]) as (db_meta, db_archive):
      print(json.dumps(db_meta), flush=True)
      if not check:
        approve("Use these exact delivered artifacts?", db)
      payload = toolkit(db, db_meta, db_archive)
      plan = db_cli(db, port, db_meta, payload, "plan")
      if check:
        hash_value = hashlib.sha256()
        size = 0
        while chunk := archive.read(1024 * 1024):
          size += len(chunk)
          require(size <= engine.MAX_ARCHIVE, "Archive too large")
          hash_value.update(chunk)
        require(hash_value.hexdigest() == meta["sha256"], "Web checksum mismatch")
        print("Web checksum verified; no database or service changes.")
        return
      with deployer.lock():
        previous = deployer.selected()
        require(not deployer.pending.exists(), "Interrupted activation; recover first")
        # Never implicitly migrate beneath a running or previously selected app.
        require(not previous or not plan["status"]["pending"],
                "Existing release needs a separate compatible migration window; deploy refused")
        if previous:
          deployer.healthy(previous)
        else:
          require(deployer.service_state()["ActiveState"] == "inactive", "Unexpected active service")
        print(json.dumps(deployer.install(meta["release"], meta["revision"], meta["sha256"], archive)))
        migrate(db, port, db_meta, payload, False)
        approve("Activate installed application?", db)
        print(json.dumps(deployer.activation(meta["release"])))


def main():
  os.umask(0o077)
  command = Path(sys.argv[0]).name
  parser = argparse.ArgumentParser(prog=command, allow_abbrev=False)
  deploy_env = {"pfc-staging-deploy": "pfc_staging", "pfc-production-deploy": "pfc_prod"}.get(command)
  if not deploy_env:
    parser.add_argument("--db", choices=DBS, required=command not in ("pfc-db-seed", "pfc-db-content"))
  parser.add_argument("--port", type=int, default=5432)
  parser.add_argument("--check", action="store_true")
  if command not in ("pfc-db-create", "pfc-db-drop"):
    parser.add_argument("--release")
  if command == "pfc-db-seed":
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--list", action="store_true")
    mode.add_argument("--remove", action="store_true")
    parser.add_argument("--set")
  if command == "pfc-db-content":
    parser.add_argument("--package", required=True)
    parser.add_argument("--sha256")
    parser.add_argument("--remove-delivery", action="store_true")
  options = parser.parse_args()
  require(1 <= options.port <= 65535, "Invalid PostgreSQL port")
  require(os.geteuid() == 0, "Run installed command using sudo")
  engine.verify_host(socket.gethostname())
  db = deploy_env or options.db
  if command == "pfc-db-content":
    require(valid_package(options.package), "Invalid package name")
    require(options.sha256 is None or engine.DIGEST.fullmatch(options.sha256), "Invalid content checksum")
    if options.remove_delivery:
      require(not options.check and not options.release and not db,
              "Delivery removal accepts only package and optional checksum; no database target")
      remove_content_delivery(options.package, options.sha256)
      return
  if command == "pfc-db-seed" and options.list:
    require(not options.set and not options.check, "List selects no seed or check mode")
    # Read-only, no database connection. Use staging's unprivileged toolkit account by default.
    db = db or "pfc_staging"
  require(db in DBS, "Select --db explicitly")
  with lock(db):
    if command == "pfc-db-create":
      create(db, options.port, options.check)
    elif command == "pfc-db-drop":
      drop(db, options.port, options.check)
    elif deploy_env:
      deploy(db, options.port, options.release, options.check)
    else:
      with delivery("db-toolkit", options.release) as (meta, archive):
        print(json.dumps(meta), flush=True)
        if not options.check and not (command == "pfc-db-seed" and options.list):
          approve("Use this exact DB toolkit?", db)
        payload = toolkit(db, meta, archive)
        if command == "pfc-db-migrate":
          migrate(db, options.port, meta, payload, options.check)
        elif command == "pfc-db-seed":
          if options.list:
            db_cli(db, options.port, meta, payload, "seed-list")
            return
          require(options.set and re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", options.set),
                  "Select an explicit seed set")
          require(not (options.check and options.remove), "Remove requires a separate approval")
          flags = ["--set=" + options.set]
          db_cli(db, options.port, meta, payload, "seed-plan", *flags)
          if not options.check:
            approve("Remove this seed?" if options.remove else "Apply this seed?", db)
            db_cli(db, options.port, meta, payload, "seed-remove" if options.remove else "seed-apply",
                   *flags, "--confirm=" + db)
        elif command == "pfc-db-content":
          with staged_content(db, options.package, options.sha256) as (content, destination):
            flags = ["--content-root=" + str(content), "--package=" + str(destination)]
            db_cli(db, options.port, meta, payload, "content-plan", *flags)
            if not options.check:
              require(engine.Deployment(DBS[db], "web").service_state()["ActiveState"] == "inactive",
                      "Stop the application before importing content")
              approve("Import this content package?", db)
              db_cli(db, options.port, meta, payload, "content-apply", *flags, "--confirm=" + db)
        else:
          raise engine.Refusal("Unknown installed command")


if __name__ == "__main__":
  try:
    main()
  except (engine.Refusal, OSError, ValueError, KeyError, TypeError,
          subprocess.SubprocessError, EOFError, KeyboardInterrupt) as error:
    # Never print subprocess arguments/environment or raw credential exceptions.
    print("PFC: " + (str(error) if isinstance(error, engine.Refusal) else
                    "Operation stopped; inspect the preceding safe output. Do not repeat creation blindly."),
          file=sys.stderr)
    sys.exit(1)
