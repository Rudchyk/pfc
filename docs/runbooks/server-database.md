# Server database lifecycle (#66)

The installed operator commands are the normal interface on Shared. Use one
command at a time; inspect and approve the displayed plan before writes.
The low-level scripts and DB toolkit remain implementation details.

| Environment | Database    | Migration owner     | Runtime login       |
| ----------- | ----------- | ------------------- | ------------------- |
| staging     | pfc_staging | pfc_staging_migrate | pfc_staging_runtime |
| production  | pfc_prod    | pfc_prod_migrate    | pfc_prod_runtime    |

## One-time infrastructure installation

Use `pnpm deliver:infra` on Work and follow the verified one-time bootstrap
and revision adoption in the [server infrastructure runbook](server-infrastructure.md).
This installs the commands and isolated DB execution account. Subsequent
infra revisions use `sudo pfc-infra`; no manual Git archive or SCP is needed.
Do not bootstrap production without separate approval.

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
Deliver an explicitly selected package independently of Git:

```bash
# Work
pnpm deliver:content --package=todo-example

# Shared
sudo pfc-db-content --db=pfc_staging --package=todo-example --check
sudo pfc-db-content --db=pfc_staging --package=todo-example
```

Delivery validates the package, publishes its checksummed JSON in a private
SSH-user directory (`pfc-content.*`), and does not log content or credentials.
The operator verifies the checksum and stages a temporary private copy for
the database OS account; that copy is cleaned after the operation. The
importer shows its plan, requires interactive approval for writes, and
rechecks conflicts atomically. If different versions of the same package
were delivered, select the exact SHA-256 with `--sha256`.

Remove delivered files when no longer needed:

```bash
sudo pfc-db-content --package=todo-example --remove-delivery
```

This confirms the package name and removes matching deliveries in the
invoking SSH user's home. Optionally specify `--sha256` to remove only one
version. It does not connect to the database, delete imported rows, or
remove unrelated artifacts. No automatic seeding, overwrite, database
delete, content publication or app deployment occurs.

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
healthy releases can be updated when no migrations are pending. Staging also
accepts a cleanly stopped previous release (inactive/dead, successful stop, no
PID or listener). A cold deploy starts the selected release directly, verifies
health and identity, and leaves staging running without enabling boot startup.
If activation fails, it restores the previous selected release without starting
it. Production still requires a healthy running previous release. An existing
release with pending schema changes is deliberately refused until a separate
compatibility and maintenance-window procedure is approved. Do not bypass
the guard by applying standalone migrations underneath a running release.

Production uses `sudo pfc-production-deploy` with the same explicit
check/approval flow, after provisioning production separately and approving
its backup/recovery policy. These commands form the interactive operator
interface; a future CD adapter can use the same reviewed artifacts and
lower-level explicit plan/confirmation contracts. There is no unattended
approval bypass.
