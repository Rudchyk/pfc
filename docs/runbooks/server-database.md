# Server database provisioning and migrations (#66)

Separate infrastructure operation, not part of web deployment. Run stages one at a time; obtain approval before provisioning, enabling login, grants or migrations. This runbook uses **staging only**. Production requires its own approval and operational backup/recovery policy. Never execute uploaded code as root; never put passwords into commands, Git, release archives, chat or runbook evidence.

| Environment | Database    | Migration owner     | Runtime login       |
| ----------- | ----------- | ------------------- | ------------------- |
| staging     | pfc_staging | pfc_staging_migrate | pfc_staging_runtime |
| production  | pfc_prod    | pfc_prod_migrate    | pfc_prod_runtime    |

PostgreSQL 15+ on the shared host, local socket for administrator and 127.0.0.1 TCP for application/migrations. The migration owner has no cluster administration privileges; the runtime role is not the owner or a member of other roles. Inspect existing HBA policy before creating logins: permit the exact target role/database pair over loopback with SCRAM authentication; ensure those roles cannot connect to unrelated databases (including existing shared databases with PUBLIC CONNECT). Do not edit shared cluster authentication or restart PostgreSQL without separate approval. Locking coordinates PFC operators, not unrelated administrators.

## 1. Read-only host inventory and creation check

On Shared:

```bash
hostname
pg_lsclusters
/usr/bin/psql --version
/usr/bin/pg_dump --version
/usr/bin/node --version
sudo ss -H -ltn 'sport = :5432'
```

Confirm the actual host and cluster port. The provisioner defaults to the reference host `shared` and PostgreSQL port `5432`; use explicit `--host=<hostname>` or `--port=<port>` overrides for a separately approved target. The explicit `--db` selects the environment and role names; no default database or remote connection. Transfer the reviewed **committed** `infra/database/provision.sh` separately (e.g. Git archive, verify SHA-256 before extraction). Run as operator, not root:

```bash
bash infra/database/provision.sh --db=pfc_staging --check
```

Check uses the existing postgres administrator through sudo and local socket; prints only target catalog identity and presence. It rejects any existing target DB or roles; no adoption, reset, drop or cross-environment restore. On approved creation only:

```bash
bash infra/database/provision.sh --db=pfc_staging
```

Without `--check`, this is the explicit create command, not a migration or destructive operation; it still requires separate operator approval. Creates roles with NOLOGIN, new database from template0, revokes PUBLIC database/schema grants, grants runtime CONNECT and USAGE. Creation is not atomic across CREATE DATABASE: if interrupted, stop and inspect, never auto-delete.

## 2. Enable approved logins and prepare operator credentials

After reviewing HBA rules, connect to the administrative database as postgres:

```bash
sudo -u postgres /usr/bin/psql -X -h /var/run/postgresql -p 5432 -d postgres
```

Enter the following interactively (password prompts are hidden; use independent strong passwords):

```sql
SET password_encryption = 'scram-sha-256';
\password pfc_staging_migrate
\password pfc_staging_runtime
ALTER ROLE pfc_staging_migrate LOGIN;
ALTER ROLE pfc_staging_runtime LOGIN;
\q
```

As the operator, prepare private directories, separate from app releases:

```bash
umask 077
mkdir -p "$HOME/pfc-db/staging/backups"
chmod 700 "$HOME/pfc-db" "$HOME/pfc-db/staging" "$HOME/pfc-db/staging/backups"
touch "$HOME/pfc-db/staging/migrate.env"
chmod 600 "$HOME/pfc-db/staging/migrate.env"
nano "$HOME/pfc-db/staging/migrate.env"
```

File contents: exactly one line `DATABASE_URL=postgresql://pfc_staging_migrate:<URL-encoded-password>@127.0.0.1:5432/pfc_staging`. Replace the placeholder privately; use percent encoding for special characters. Runtime password goes only into the root-owned environment file in the later activation step, never into this config. No dotenv, shell sourcing, or inherited PG routing. Migration CLI validates identity against the actual connection, owner role, host, port and release.

## 3. Build and deliver migrations (Work)

Use clean committed revision, Docker, pinned Node/pnpm, same migration registry as the selected web release. A later tooling-only revision is acceptable only when the registry and migration files are identical to the selected application revision. No build/install on Shared.

```bash
pnpm build:db:linux
pnpm deliver:db:linux
# Optional exact override (recommended for automation):
pnpm deliver:db:linux --target=shared --release='<exact-migration-release-id>'
```

Defaults to the newest published migration artifact and SSH alias `shared`; refuses invalid or ambiguous newest artifacts without fallback. Transport selects no environment. Uses `releases/db-migrations/`, immutable artifact and checksum metadata. SSH delivery outputs `directory`, `archive`, `revision`, `release`, `sha256`; no remote execution. On Shared, go to the returned private upload folder. Verify expected SHA from Work before extracting as the unprivileged operator:

```bash
echo '<expected-sha256>  db-migrations.tar.gz' | sha256sum -c -
mkdir payload
tar -xzf db-migrations.tar.gz -C payload
```

Stop if checksum fails. Do not extract over existing files. Set actual output values (nonsecret) and use an identical target for every command:

```bash
release='<exact-migration-release-id>'
revision='<full-git-sha>'
dbtool() {
  /usr/bin/node "$PWD/payload/packages/db/scripts/server-db.ts" "$@" \
    --host=shared --environment=staging --db=pfc_staging --port=5432 \
    --release="$release" --revision="$revision" \
    --config="$HOME/pfc-db/staging/migrate.env" \
    --backup-dir="$HOME/pfc-db/staging/backups"
}
dbtool plan
```

Plan is read-only: identity, registry digests, ledger, pending migrations, pristine flag and backup requirement. No schema writes. Inspect output and independently approve its confirmation hash. Stop if unexpected, never substitute another target.

## 4. Migrate

Quiesce writers (web, workers and other operators) before backup or migration; keep them quiesced through verification. Pristine database may skip migration backup only if the existing catalog gate proves it; otherwise backup is mandatory even in staging (not periodic backup policy). Run backup only if plan says required, then apply using the exact same approved plan hash:

```bash
confirmation='<approved-plan-confirmation>'
# Only if backupRequired is true:
dbtool backup --confirm="$confirmation"
dbtool migrate --confirm="$confirmation"
dbtool plan
```

The tool rechecks plan under the canonical advisory lock; current migration ledger must be contiguous; existing backups must match the database identity, ledger, registry and 30-minute age gate. A changed plan aborts. No seeds, data import, or auto-rollback. A failed or interrupted migration requires inspection before retry. Expected verification: no pending migrations, four known entries at initial #66 registry. Review the new plan and confirm its new hash for a repeated `dbtool migrate --confirm=<new-confirmation>`; expect `applied: 0` and an unchanged ledger. Do not reuse a stale confirmation.

## 5. Grant and verify runtime access

Review the grant contract against the actual selected app and complete ledger. As migration owner (interactive password prompt, never pass in argv):

```bash
/usr/bin/psql -X -h 127.0.0.1 -p 5432 -U pfc_staging_migrate -d pfc_staging -W
```

```sql
\conninfo
SELECT name FROM public.sequelize_meta ORDER BY name;
SELECT table_name, column_name, data_type, is_nullable
FROM information_schema.columns WHERE table_schema = 'public'
ORDER BY table_name, ordinal_position;
\d public.todos
\d public.todo_categories
-- Verify against registry: 4 ledger entries, UUID todos PK, nullable
-- category_code FK with RESTRICT and index, nullable text description,
-- categories code PK. Stop before grants if schema differs.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.todos TO pfc_staging_runtime;
GRANT SELECT ON TABLE public.todo_categories TO pfc_staging_runtime;
\q
```

```bash
dbtool runtime-check
/usr/bin/psql -X -h 127.0.0.1 -p 5432 -U pfc_staging_runtime -d pfc_staging -W
```

```sql
SELECT current_database(), current_user, session_user, inet_server_addr(), inet_server_port();
SELECT count(*) FROM public.todos;
SELECT count(*) FROM public.todo_categories;
-- Expected false for all:
SELECT has_schema_privilege(current_user, 'public', 'CREATE'),
       has_table_privilege(current_user, 'public.sequelize_meta', 'SELECT'),
       has_table_privilege(current_user, 'public.todo_categories', 'UPDATE');
\q
```

These are read-only effective privilege checks; do not attempt destructive operations against the shared DB. Validate runtime credentials separately with the real app readiness endpoint when activation is explicitly authorized. Do not grant ledger access, owner membership, CREATE or TEMP. New migrations that add tables need an explicit reviewed runtime grant contract.

Record only nonsecret release IDs, identity, ledger status and PASS/FAIL in the operator runbook evidence. Return to [deployment runbook](production-deploy.md) for #54 activation and rollback checks.

## Appendix: disposable initial staging cleanup

Only for an explicitly approved, newly provisioned, unused staging database. Stop if it has any application objects, enabled logins, other connections or uncertain ownership; normal database removal requires a separate backup/recovery decision. Never use this procedure for production or use force, DROP OWNED or CASCADE to remove role dependencies.

On Shared, inspect before dropping:

```bash
sudo -u postgres /usr/bin/psql -X -w -h /var/run/postgresql -p 5432 -d pfc_staging -v ON_ERROR_STOP=1 <<'SQL'
BEGIN READ ONLY;
SELECT current_database(), current_user, pg_get_userbyid(datdba) AS owner
FROM pg_database WHERE datname = current_database();
SELECT n.nspname, c.relname
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
  AND left(n.nspname, 3) <> 'pg_';
SELECT pid, usename FROM pg_stat_activity
WHERE datname = current_database() AND pid <> pg_backend_pid();
SELECT rolname, rolcanlogin FROM pg_roles
WHERE rolname IN ('pfc_staging_migrate', 'pfc_staging_runtime');
ROLLBACK;
SQL
```

Expect staging owned by its migration role, no user relations or other connections and both roles NOLOGIN. Only after review, drop just the explicitly named database with an interactive confirmation (no force):

```bash
sudo -u postgres /usr/bin/dropdb -w -i -h /var/run/postgresql -p 5432 \
  -U postgres --maintenance-db=postgres pfc_staging
```

If recreating the entire disposable provisioning fixture, and only after confirming successful database removal, explicitly remove the two disabled staging roles; PostgreSQL refuses if dependencies remain. Do not retry by deleting unrelated dependencies.

```bash
sudo -u postgres /usr/bin/psql -X -w -h /var/run/postgresql -p 5432 -d postgres \
  -v ON_ERROR_STOP=1 -c 'DROP ROLE pfc_staging_runtime, pfc_staging_migrate;'
```

Re-run provisioning preflight from the approved revision before creating again.
