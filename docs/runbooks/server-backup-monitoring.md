# PFC backup monitoring (#103)

The project owns an independent `backup-monitoring` infrastructure scope. Shared
Prometheus discovers the rule fragment through its existing glob and the existing
Node Exporter collects the metric file. No scrape target, exporter daemon, shared
configuration change, database access or backup service change is required.

## Files and contract

| Managed source                                | Target                                              |
| --------------------------------------------- | --------------------------------------------------- |
| `infra/backup-monitoring/collect.py`          | `/usr/local/libexec/pfc/backup-monitoring.py`       |
| `infra/systemd/pfc-backup-monitoring.service` | `/etc/systemd/system/pfc-backup-monitoring.service` |
| `infra/systemd/pfc-backup-monitoring.timer`   | `/etc/systemd/system/pfc-backup-monitoring.timer`   |
| `infra/prometheus/rules/58-pfc-backup.yml`    | `/etc/prometheus/rules/58-pfc-backup.yml`           |

The root oneshot publishes `/var/lib/prometheus/node-exporter/pfc_backup.prom`
atomically, every five minutes on a calendar timer that re-arms independently
of the previous collector result. It reads bounded root-owned
`/srv/pfc/production/db/backup-status.json` and read-only systemd properties.
It never invokes a backup or opens a DB connection. No secret or variable
cardinality label is exported. All gauges have fixed `backup="postgres"` and
`environment="production"` labels; Node Exporter scrape labels are added externally.

- `pfc_backup_collection_timestamp_seconds`: latest successful collection.
- `pfc_backup_status_valid`, `pfc_backup_service_state_valid`,
  `pfc_backup_timer_state_valid`: explicit validity gauges.
- `pfc_backup_last_run_known` and `pfc_backup_last_run_success`: completion
  evidence; success is omitted when unknown or in flight; a completed nonzero
  service result reports failure even if the job never obtained its lock.
- `pfc_backup_running`: emitted when service state is available and consistent.
- `pfc_backup_last_success_known`: explicit availability of a previous successful backup.
- `pfc_backup_last_success_timestamp_seconds`: last recorded successful backup,
  independent of the current attempt.
- `pfc_backup_last_attempt_timestamp_seconds`: latest known attempt.
- `pfc_backup_last_trigger_timestamp_seconds`: actual backup timer trigger.

After reboot systemd may no longer prove the previous result. Retain the last
recorded success timestamp, but do not invent a fresh successful outcome.
A missing/untrusted input yields invalid/unknown metrics; output publication
failure leaves an aging previous sample. A missing timestamp is not zero.
Telemetry warnings use the stable backup/environment label set, not scrape
labels, so simultaneous invalid inputs and missing samples cannot duplicate
the alert. A valid first backup in progress without a prior success does not
raise an unknown-outcome warning.

| Alert                     | Severity | Condition / persistence                 |
| ------------------------- | -------- | --------------------------------------- |
| PFCBackupFailed           | critical | Confirmed completed failure / 5 min     |
| PFCBackupOverdue          | critical | Success, attempt or trigger >30h / 10m  |
| PFCBackupTelemetryInvalid | warning  | Missing, invalid, stale (>15m) / 10 min |

## Approved delivery only

From the reviewed exact committed revision on Work, use the established infra
delivery command and record its full revision and archive SHA-256. Follow the
[trusted infrastructure runbook](server-infrastructure.md) for archive custody
and verification. Before the one-time anchor extension, verify the source and
installed anchor hash; do not bootstrap an untrusted checkout.

On Shared, check that the existing rule glob and Node Exporter textfile
collector are installed, the output path is unused, and the backup timer is healthy.
The observed `/var/lib/prometheus` parent may be owned by the local
`prometheus:prometheus` account (or root); all other ancestors and the
`node-exporter` directory must be root-owned and not group/world writable.
The collector and operator open directories without following symlinks, pin
the root-owned textfile directory by file descriptor, and use descriptor-relative
output writes/removal. A directory replacement is detected and fails closed.
If the directory trust contract differs, stop; do not change Shared permissions.

From the reviewed extracted archive, run the explicit operator upgrade:

```bash
sudo bash infra/operator/install.sh --upgrade-backup-monitoring
sudo pfc-infra install --scope=backup-monitoring --revision="$revision" --sha256="$digest" --check
```

Review the plan and approved digest. Initial installation and configuration
changes require the collector and its timer to be stopped. Install only after
production authorization.

```bash
sudo pfc-infra install --scope=backup-monitoring --revision="$revision" --sha256="$digest"
sudo systemctl daemon-reload
sudo systemctl start pfc-backup-monitoring.service
curl -fsS http://127.0.0.1:9100/metrics | grep '^pfc_backup_'
sudo systemctl enable --now pfc-backup-monitoring.timer
sudo promtool check config /etc/prometheus/prometheus.yml
sudo systemctl reload prometheus
sudo pfc-infra status --scope=backup-monitoring
```

Check the live Prometheus rules and metrics, collector timer, backup timer, and
Node Exporter textfile scrape error. Do not induce a real DB backup failure.
The operator does not activate systemd units or reload Prometheus implicitly.

## Rollback and removal

Stop the monitoring timer, wait for its collector to finish, and use
`pfc-infra rollback --scope=backup-monitoring --revision=<stored-revision> --check`
before the reviewed rollback. Then daemon-reload, run the collector, enable
the monitoring timer, validate and reload Prometheus as above.

For removal, disable only the monitoring timer and wait for the collector to
finish (do not stop the actual backup timer). Review and execute:

```bash
sudo systemctl disable --now pfc-backup-monitoring.timer
sudo pfc-infra disable --scope=backup-monitoring --check
sudo pfc-infra disable --scope=backup-monitoring
sudo systemctl daemon-reload
sudo promtool check config /etc/prometheus/prometheus.yml
sudo systemctl reload prometheus
sudo pfc-infra status --scope=backup-monitoring
```

Only the managed files and disposable PFC metric output are removed. The
backup service, backup timer/status/data, web scrape and rules, Shared rules,
and central config remain unchanged. If a pending transaction exists, use
`pfc-infra recover --scope=backup-monitoring` with the timer stopped and the
collector idle, then review reload requirements. Stored revisions remain intact.

## DB-free checks

```bash
python3 -m unittest discover -s infra/backup-monitoring
python3 -m unittest discover -s infra/operator -p test_infra_revision.py
node --test scripts/infra-artifact.unit.test.mjs
promtool check rules infra/prometheus/rules/58-pfc-backup.yml
promtool test rules infra/prometheus/tests/pfc-backup.test.yml
```
