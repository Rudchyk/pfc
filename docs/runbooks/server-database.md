# Server database lifecycle (#66)

The installed operator commands are the normal interface on Shared. Use one
command at a time; inspect and approve the displayed plan before writes.
The low-level scripts and DB toolkit remain implementation details.

| Environment | Database    | Migration owner     | Runtime login       |
| ----------- | ----------- | ------------------- | ------------------- |
| staging     | pfc_staging | pfc_staging_migrate | pfc_staging_runtime |
| production  | pfc_prod    | pfc_prod_migrate    | pfc_prod_runtime    |

## One-time infrastructure installation

On Work, obtain the reviewed, committed infrastructure revision. Transfer a
Git archive containing `infra/operator`, `infra/database`, and
`infra/deploy/release.py` through SSH and verify its SHA-256 before extracting.
This is trusted infrastructure, not an application upload. On Shared, from the
verified extraction directory:

```bash
sudo bash infra/operator/install.sh --environment=staging
sudo pfc-db-create --help
```

This installs the commands in `/usr/local/sbin/` with their root-owned
implementation in `/usr/local/libexec/pfc/`. It also creates an isolated
non-login execution account and directories for the selected environment.
Reinstallation of the same revision is idempotent. No database, passwords,
migration, service start or global PostgreSQL policy is changed. Install
production separately only when approved.

## Create or reset the database

PostgreSQL 15+ must be local, with SCRAM authentication over loopback and
the shared cluster CONNECT policy already enforced. The PFC commands never
change other databases, cluster-wide grants, HBA, or PostgreSQL services.

```bash
sudo pfc-db-create --db=pfc_staging --check
sudo pfc-db-create --db=pfc_staging
```

Enter two different strong passwords once each, privately (minimum 16
printable ASCII characters). The command creates the DB and restricted roles,
verifies isolation, stores the corresponding encoded URLs, enables the logins
and verifies both actual connections. No manual URL encoding, copying
passwords, editing env files or SQL is needed. Default PostgreSQL port is 5432;
override with `--port=...` consistently for a nonstandard cluster.

| Path under /srv/pfc/staging | Access                                             |
| --------------------------- | -------------------------------------------------- |
| `db/config/migrate.env`     | DB execution account, 0600; root-controlled parent |
| `shared/config/web.env`     | root:root, 0600; systemd reads it                  |
| `db/backups/`               | DB execution account, 0700                         |
| `db/content/`               | DB execution account, 0700                         |
| `db/releases/`              | root-owned verified immutable toolkits             |

Creation refuses existing roles, databases or managed credentials. If any
step fails after creating objects, do not rerun blindly: inspect the state.
Never print the credential files or reset passwords as troubleshooting.

For the **initial empty staging fixture only**, with the web service inactive:

```bash
sudo pfc-db-drop --db=pfc_staging --check
sudo pfc-db-drop --db=pfc_staging
```

Read the check result, then confirm the exact database name interactively.
The command verifies the pristine catalog, ownership, role privileges,
no active connections and no external dependencies, disables its two logins,
rechecks the drop guard, drops the DB and roles, and removes only managed
credentials. If interrupted after disabling logins, stop and inspect.
It never drops production or a migrated database, forces disconnected
sessions, or deletes backups, content or application releases.

## Deliver reviewed DB tooling

On Work, build from the committed source and use the existing delivery command:

```bash
pnpm build:db:linux
pnpm deliver:db
# Optional explicit override:
pnpm deliver:db --host=shared --release='<exact-db-release-id>'
```

A delivery publishes the archive and a receipt containing its kind, release,
revision and SHA-256 in the SSH user's private upload directory. It does not
execute or install anything. The installed commands discover the newest
published matching artifact by release ID; conflicting receipts or checksum
mismatches fail closed. Old deliveries without a receipt must be delivered again.
For reproducible operations, specify `--release=<id>` explicitly.

Server commands must be run through sudo by the same account that received
the uploads. A receipt is a transport-consistency check, not a signature:
operators must independently trust the reviewed build and the displayed
identity. Uploaded JavaScript runs only as the isolated database OS account,
never as root. A check may cache a verified immutable toolkit in the
environment's release storage, but it does not change the database.

## Migrations

```bash
sudo pfc-db-migrate --db=pfc_staging --check
sudo pfc-db-migrate --db=pfc_staging
```

Review the revision and the read-only migration plan. Apply requires explicit
interactive confirmation of the rendered plan; the wrapper passes its hash
to the existing migration CLI and the CLI refuses a changed plan. For pending
migrations the app must be inactive. An initial pristine DB requires no
backup; when the migration contract requires a backup, the wrapper creates
and verifies it before applying. The fixed runtime privilege contract is
applied after migrations (CRUD on todos, read-only reference categories;
no migration ledger access), then verified. No seeds or content are applied.

## Reference seeds

```bash
sudo pfc-db-seed --list
sudo pfc-db-seed --db=pfc_staging --set=todo-categories --check
sudo pfc-db-seed --db=pfc_staging --set=todo-categories
sudo pfc-db-seed --db=pfc_staging --set=todo-categories --remove
```

List reads the reviewed toolkit without connecting to the DB. The other
commands use the existing seed contract; confirm writes interactively.
Removal is explicit and subject to the seed engine's dependency checks.
Reference seeds are versioned; do not use them for editorial content.

## Content packages

Content is deliberately not shipped inside app or DB toolkit releases.
Privately transfer the explicitly approved package to
`/srv/pfc/staging/db/content/<package-id>/` as the database OS account,
with its `manifest.json` and `data.json`. Use approved private storage and
package handoff; never commit real content or print it in logs. Then:

```bash
sudo pfc-db-content --db=pfc_staging --package=todos-demo --check
sudo pfc-db-content --db=pfc_staging --package=todos-demo
```

The tool validates the package and shows its plan. Apply requires interactive
approval and the existing importer rechecks conflicts atomically. No automatic
seeding, overwrite, delete, content publication or app deployment occurs.

## Deploy application

Deliver the web and DB artifacts from the same reviewed Git revision:

```bash
pnpm build:linux --app=web
pnpm build:db:linux
pnpm deliver
pnpm deliver:db
```

On Shared:

```bash
sudo pfc-staging-deploy --check
sudo pfc-staging-deploy
```

The wrapper selects the newest web release and a DB toolkit of the same
revision (override web release with `--release`). It verifies the delivered
identities and hashes, presents the migration plan, installs the immutable
release, applies approved initial migrations if needed, verifies runtime
permissions and activates via the existing health-checked installer. No
seed/content import, nginx changes or service enable is implicit. Existing
healthy releases can be updated when no migrations are pending. An existing
release with pending schema changes is deliberately refused until a separate
compatibility and maintenance-window procedure is approved. Do not bypass
the guard by applying standalone migrations underneath a running release.

Production uses `sudo pfc-production-deploy` with the same explicit
check/approval flow, after provisioning production separately and approving
its backup/recovery policy. These commands form the interactive operator
interface; a future CD adapter can use the same reviewed artifacts and
lower-level explicit plan/confirmation contracts. There is no unattended
approval bypass.
