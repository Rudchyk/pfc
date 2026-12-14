# Server database backup (#40)

This is the local, project-owned PostgreSQL backup layer. It is independent of application, migration and reverse-proxy revisions. Offsite copies and restore from offsite have a separate [concept and pilot runbook](server-offsite-backup.md) (#97). Real remote activation and recovery remain separate acceptance gates. The project-owned backup metrics and alerts use an independent scope; see [backup monitoring](server-backup-monitoring.md). A backup on the same host does not protect against loss of that host.

## Policy

| Environment | Database      | Ordinary backup                       | Automatic retention                            |
| ----------- | ------------- | ------------------------------------- | ---------------------------------------------- |
| Production  | `pfc_prod`    | Manual and daily at 03:15 Europe/Kyiv | 14 days, always retain newest verified archive |
| Staging     | `pfc_staging` | Manual only                           | None                                           |

The persistent timer catches up a missed run after downtime. Only a successful scheduled dump can trigger production retention. Ordinary dumps are PostgreSQL custom format with SHA-256 sidecars, private to the dedicated DB OS account. The catalog and checksum are verified before publication and again before list, retention and restore. No global PostgreSQL, Nginx or other project configuration changes.

Ordinary archive storage: `/srv/pfc/<environment>/db/backups/regular/<database>/`. Migration backup evidence in `/srv/pfc/<environment>/db/backups/<database>/` is separate and never pruned by this timer. An incomplete or corrupt published archive stops retention; investigate before any manual cleanup. Do not remove migration evidence.

## Install the backup scope

On Work, from the approved clean issue revision:

```bash
pnpm build:db:linux
pnpm deliver:db
pnpm deliver:infra
```

Review release/revision/checksum output. For an existing #38 or initial #40 installation, verify the delivered infra archive against the Work checksum, unpack into a private directory, then run the one-time extension on Shared:

```bash
sudo bash payload/infra/operator/install.sh --upgrade-backup
```

For a fresh server the normal operator bootstrap already includes the backup scope. For an existing host, first adopt the new operator scope (including the updated Node compatibility guard). Use the exact Work SHA-256 in all commands.

```bash
sudo pfc-infra install --scope=operator --sha256=<sha256> --check
sudo pfc-infra install --scope=operator --sha256=<sha256>
sudo pfc-infra status --scope=operator
```

Install the backup scope independently:

```bash
sudo pfc-infra install --scope=backup --sha256=<sha256> --check
sudo pfc-infra install --scope=backup --sha256=<sha256>
sudo systemctl daemon-reload
sudo pfc-infra status --scope=backup
```

No installation starts the timer or modifies database records. The timer and backup service must be inactive before changing or rolling back the backup scope; stop the timer and wait for any active backup to finish, then install and separately restore the previous scheduling state after verification.

## Manual backups

```bash
sudo pfc-db-backup --db=pfc_staging
sudo pfc-db-backup --db=pfc_staging --list
sudo pfc-db-backup --db=pfc_prod
sudo pfc-db-backup --db=pfc_prod --list
```

The first manual backup displays the delivered DB toolkit identity for approval; a successful run pins that installed immutable toolkit for subsequent operations. Use `--release=<release-id>` on a manual backup to review and change the pin. A failed new backup leaves the existing pin unchanged. The timer uses only the pinned toolkit, never an uploaded or latest unverified artifact. No passwords are entered or printed: the managed migration credentials established by `pfc-db-create` are reused. Default port 5432; manual commands may pass `--port`, which must match the pin. The production timer uses the default port.

## Enable production schedule

First verify the production manual backup and review proposed expiry:

```bash
sudo pfc-db-backup --db=pfc_prod --retention-check
sudo systemctl start pfc-db-backup.service
sudo systemctl show pfc-db-backup.service -p Result -p ExecMainStatus
sudo pfc-db-backup --db=pfc_prod --list
sudo systemctl enable --now pfc-db-backup.timer
systemctl list-timers pfc-db-backup.timer --all
sudo journalctl -u pfc-db-backup.service -n 30 --no-pager
```

The service executes the production dump and retention; review the expiry plan before the first execution. Inspect failures using the service journal and root-only `/srv/pfc/production/db/backup-status.json`. It records the last scheduled attempt, its success flag and last successful completion timestamps (Unix seconds). A failed or interrupted attempt retains the previous success timestamp. A failure before the operation lock is acquired is reported by systemd. Do not mistake an active timer for a successful backup.

## Restore

Restore is an explicit recovery operation, not a deployment or rollback step. Use an exact verified archive name from `--list` for the same environment. The database must already exist, be verified empty, and the associated app must be inactive. Ensure no other writers are connected. Never drop or overwrite a live database to make this command work.

```bash
sudo pfc-db-restore --db=pfc_staging --file=<archive-name.dump>
```

The command checks the archive, target identity and emptiness and runs a single-transaction restore without owner or ACL replay. After restore, verify migration status and reconcile the approved runtime privilege contract before starting the app. No automatic application start. A restore to an occupied database is rejected. Cross-environment restore is not part of this operator interface.

## Verification

- Unit and infrastructure tests cover archive scope, retention, unsafe files, candidate installation, drift and rollback.
- On Shared, test a manual staging dump and list before production. Verify archive mode, checksum and catalog without printing credentials.
- Rehearse successful restore and occupied-target refusal in an isolated disposable PostgreSQL cluster with synthetic data, not in the live staging or production database.
- Verify production timer scheduling, job success, separate app state, and no changes to other services before accepting the task.
