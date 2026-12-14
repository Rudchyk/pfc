# Server encrypted offsite backup (#97)

## Scope and phase boundary

The PFC-owned `offsite-backup` scope is independent of `backup`, `backup-monitoring`, application releases and the Shared infrastructure repository. It consumes an already verified production dump; it does not connect to PostgreSQL, run a dump, change the original timer, or upload staging or migration backups.

**Concept and DB-free QA first.** Google Drive, OAuth, rclone configuration, a remote repository, package installation on Shared, production activation, retention deletion and live database recovery require a separate operational approval. A synthetic local backend is not evidence of working Google Drive or host-loss recovery.

## Contracts

- Source: newest complete `pfc_prod_*.dump` and its matching `.dump.sha256` under `/srv/pfc/production/db/backups/regular/pfc_prod/`. Reject stale (over 30 hours), future, ambiguous, malformed, unsafe and corrupt newest archives without falling back to older ones.
- Acquire the existing database operation lock only while copying the source into a private temporary directory. Recalculate SHA-256, verify the PostgreSQL archive catalog locally, then release the local backup lifecycle from the remote upload.
- Restic encrypts and authenticates the snapshot before sending it through rclone. The repository is dedicated to this database and pinned by its exact repository ID. Do not use direct unencrypted `rclone copy`, shared unrelated repositories, or a shared restic password.
- Upload starts at 04:30 Europe/Kyiv, separately from the existing 03:15 local backup. A persistent timer catches missed runs; if the newest usable archive is stale, the job refuses it. A failed job is retried on the next daily trigger or by explicit operator action. The existing local backup alert independently reports failures.
- A snapshot has the fixed host `pfc-production` and candidate tag until the successful upload and repository metadata check complete. Only then is it promoted to `pfc-postgres-production`. Exit code 3 (partial backup) is a failure.
- The snapshot payload contains only the archive, SHA-256 sidecar and `recovery.json` (database, archive identity, digest, source timestamp). Temporary upload material is removed at the end of normal execution. A killed process can leave a private directory; inspect and remove only an identified orphan with both timers stopped and no operation running.
- A successful status records both the upload completion and the original archive timestamp. Uploading yesterday's archive again must not make an old recovery point look fresh.
- Proposed retention: last 1, daily 30, weekly 8, monthly 12, restricted to the dedicated host and accepted tag. The repository is not automatically pruned or deleted. Retention planning is dry-run; review and obtain explicit approval before any real forget/prune operation.
- The provisional maximum recovery-point age is 30 hours. Real RPO and RTO require a timed offsite restore rehearsal. Restic encryption alone does not protect against deletion by an attacker holding the remote write credential.

## Files and ownership

The revisioned artifact contains the following managed files:

- `infra/offsite-backup/offsite.py` → `/usr/local/libexec/pfc/offsite-backup.py`
- `infra/backup-monitoring/collect.py` → `/usr/local/libexec/pfc/offsite-monitoring.py`
- `infra/systemd/pfc-offsite-backup.service` and `infra/systemd/pfc-offsite-backup.timer` → `/etc/systemd/system/`
- `infra/systemd/pfc-offsite-monitoring.service` and `infra/systemd/pfc-offsite-monitoring.timer` → `/etc/systemd/system/`
- `infra/prometheus/rules/59-pfc-offsite-backup.yml` → `/etc/prometheus/rules/59-pfc-offsite-backup.yml`

The operator creates root-owned private state at `/srv/pfc/production/offsite` (0700). Its `config.json`, `restic-password`, `rclone.conf` and `backup-status.json` are root:root 0600. Credentials, repository password, cache, operation locks and restored archives never enter Git or the infra artifact. The repository password and disaster recovery access information must also be recoverable from independent secure storage if Shared is lost.

The existing Node Exporter textfile directory receives only `pfc_offsite_backup.prom` (0644). Prometheus discovers the standalone rule file using the existing glob. No shared rule, scrape target or dashboard is rewritten; no exporter restart is needed.

## Phase 1: DB-free validation

Run from a clean Work checkout. The Python suite requires no DB and mocks backend calls. Where installed, Restic and rclone additionally exercise a synthetic **local** repository in a temporary directory; that is not a Google Drive connection.

```bash
pnpm check
python3 -m unittest discover -s infra/offsite-backup
python3 -m unittest discover -s infra/backup-monitoring
python3 -m unittest discover -s infra/operator
node --test scripts/infra-artifact.unit.test.mjs
promtool check rules infra/prometheus/rules/59-pfc-offsite-backup.yml
promtool test rules infra/prometheus/tests/pfc-offsite-backup.test.yml
systemd-analyze verify infra/systemd/pfc-offsite-*.service infra/systemd/pfc-offsite-*.timer
systemd-analyze calendar --iterations=3 '*-*-* 04:30:00 Europe/Kyiv'
pnpm build
```

The mocked tests cover the newest archive, freshness, corrupt/incomplete pairs, symlinks and hardlinks, failed upload, preserved last success/source, exact repository identity, candidate promotion, standby retention, file recovery, scope isolation and historical delivery compatibility. Do not report unexecuted tools as passing.

## Phase 2: authorized operational pilot

1. Verify installed tool versions, support for the required Restic/rclone flags, available disk space for a full staged dump and recovery copy, the original backup health and Shared monitoring discovery.
2. From Work deliver the exact approved Git revision using `pnpm deliver:infra --host=shared --revision=<full-revision>`. Verify the SHA-256, extract into a private root-owned review directory, validate the rules and systemd units. Verify the current operator SHA-256 against the reviewed #103 anchor, and independently verify the new anchor SHA-256 from the reviewed revision. Back up the old anchor before extending it with `sudo bash infra/operator/install.sh --upgrade-offsite-backup`, run only from that verified directory.
3. Review `sudo pfc-infra install --scope=offsite-backup --revision="$revision" --sha256="$digest" --check`. Install only this scope after review. Run `sudo systemctl daemon-reload`. Leave both new timers disabled until the next steps succeed.
4. Independently provision a dedicated, least-privilege rclone remote, with explicit operator consent. `infra/offsite-backup/rclone.conf.example` is only a nonfunctional example, not a token or authorization flow. Google Drive is an intended pilot backend, not a hardcoded dependency; validate the chosen Google account, dedicated destination, granted scope, token refresh and access from Shared. Never paste token JSON into chat or Git. Use root-private files, not shell arguments containing credentials. Do not initialize an existing/unknown remote.
5. Create a new dedicated Restic repository only after verifying the selected destination is empty and authorized. Store a unique high-entropy repository password in the private password file and independent recovery storage. Use the nonsecret `config.example.json` template for the repository URI and retention parameters; replace the placeholder with the exact repository ID from `restic cat config`, reviewed against the intended remote. Pin this ID before the first scheduled run.

Use the existing private configuration with explicit Restic parameters for initialization or approved diagnostics:

```bash
sudo -i
umask 077
state=/srv/pfc/production/offsite
export RCLONE_CONFIG="$state/rclone.conf" RESTIC_CACHE_DIR="$state/cache"
repo=rclone:pfc-offsite:pfc/production/postgres
restic_args=(--repo "$repo" --password-file "$state/restic-password" -o rclone.program=/usr/bin/rclone)
# ONLY following approval of a newly provisioned empty destination:
# /usr/bin/restic "${restic_args[@]}" init
/usr/bin/restic "${restic_args[@]}" cat config
exit
```

Do not run manual Restic commands concurrently with the scope's operations. Review the actual repository config without disclosing secrets, write the pinned config with 0600 permissions, and keep both timers stopped throughout setup.

## Activation and verification (after pilot approval)

```bash
sudo systemctl start pfc-offsite-backup.service
sudo systemctl start pfc-offsite-monitoring.service
curl -fsS http://127.0.0.1:9100/metrics | grep '^pfc_offsite_backup_'
curl -fsS http://127.0.0.1:9100/metrics | grep '^node_textfile_scrape_error'
sudo promtool check config /etc/prometheus/prometheus.yml
```

First verify a real snapshot and restore it as described below. Then activate both timers and reload Prometheus with its approved reload mechanism, not a restart. Verify actual loaded rules, current revision, next trigger, and subsequent automatic collector and backup runs.

```bash
sudo systemctl enable --now pfc-offsite-backup.timer pfc-offsite-monitoring.timer
sudo systemctl reload prometheus
sudo pfc-infra status --scope=offsite-backup
systemctl list-timers --all --no-pager 'pfc-offsite-*'
systemctl list-timers --all --no-pager pfc-db-backup.timer
```

Expect no drift, all managed targets matching, both new timers active, local backup timer unchanged and an error-free textfile collector. `PFCOffsiteBackupFailed` reports a confirmed failed completed attempt; `PFCOffsiteBackupOverdue` covers age of the success, source archive, attempt and trigger; `PFCOffsiteBackupTelemetryInvalid` reports missing, inconsistent or stale telemetry. Check Alertmanager delivery as a separately authorized operational acceptance step.

## Integrity, retention and recovery

These explicit operations share the scheduled job's nonblocking lock and verify the repository identity. There is no automatic destructive retention operation.

```bash
sudo /usr/bin/python3 -I /usr/local/libexec/pfc/offsite-backup.py check
sudo /usr/bin/python3 -I /usr/local/libexec/pfc/offsite-backup.py retention-plan
sudo /usr/bin/python3 -I /usr/local/libexec/pfc/offsite-backup.py restore --snapshot=<exact-accepted-64-hex-id>
```

The full integrity check reads remote data and can be expensive. Run in an approved maintenance window with sufficient time and bandwidth. The retention plan identifies snapshots without deleting anything. Real deletion and pruning require a separate review of the exact plan, repository, most recent recoverable snapshot and rollback limitations. Failed/candidate snapshots are never automatically removed.

For recovery, inspect the accepted snapshot inventory in the pinned repository. The restore command only accepts an exact full ID with the expected host and accepted tag. It restores files to a new root-private recovery directory, verifies Restic data, SHA-256, manifest and PostgreSQL archive catalog. It does not connect to a database. The operator must review the recovered files, duration and age, and securely dispose of the temporary recovery directory when no longer required. A database restore is a separate operation using the [local backup runbook](server-backup.md) and its explicitly authorized empty-target policy; never overwrite live production as a test.

## Independent removal or rollback

Stop both timers, wait for in-flight service and manual operations, and disable the timers. Check and review the proposed disable or exact revision rollback first. Then perform the reviewed operation, daemon-reload, validate and reload Prometheus.

```bash
sudo systemctl disable --now pfc-offsite-backup.timer pfc-offsite-monitoring.timer
sudo pfc-infra disable --scope=offsite-backup --check
# After explicit review:
sudo pfc-infra disable --scope=offsite-backup
sudo systemctl daemon-reload
sudo promtool check config /etc/prometheus/prometheus.yml
sudo systemctl reload prometheus
sudo pfc-infra status --scope=offsite-backup
```

Rollback uses `pfc-infra rollback --scope=offsite-backup --revision=<stored-revision> --check` followed by explicit reviewed activation; recovery uses `pfc-infra recover --scope=offsite-backup` with both timers stopped. These operations own only the seven managed targets and disposable textfile output, not the shared configuration, existing local backup, credentials, private state or remote snapshots. Remote revocation and deletion are separate, explicitly authorized operations.
