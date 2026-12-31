# Server Prometheus (#42)

Shared Infrastructure owns the Prometheus service, central configuration,
native scrape fragment include and generic alerts. PFC owns exactly these files:

| Git source                                   | Installed target                              | Scope                   |
| -------------------------------------------- | --------------------------------------------- | ----------------------- |
| `infra/prometheus/scrape/pfc-production.yml` | `/etc/prometheus/scrape.d/pfc-production.yml` | `prometheus-production` |
| `infra/prometheus/rules/57-pfc-web.yml`      | `/etc/prometheus/rules/57-pfc-web.yml`        | `prometheus-production` |
| `infra/prometheus/scrape/pfc-staging.yml`    | `/etc/prometheus/scrape.d/pfc-staging.yml`    | `prometheus-staging`    |

Shared must first enable native `scrape_config_files` (Prometheus >= 2.43),
create the root-owned fragment directory and support the generic
`monitoring="on-demand"` exclusion in TargetDown. Do not edit the central
configuration from PFC. Existing shared jobs/rules stay in their original
ownership. Project changes are reviewed and committed here, then published
as checksummed infra revisions. No server-to-Git synchronization is needed;
status detects drift and refuses to overwrite unmanaged changes.

## Monitoring contract

| Environment | Target                       | Monitoring                                    |
| ----------- | ---------------------------- | --------------------------------------------- |
| Production  | `127.0.0.1:7100/api/metrics` | Continuous; generic TargetDown and PFC alerts |
| Staging     | `127.0.0.1:7101/api/metrics` | On demand; no PFC paging when stopped         |

The jobs are `pfc-web-production` and `pfc-web-staging` (15s interval, 5s timeout). PfcWebNotReady requires
successful scraping and readiness 0 for two minutes. PfcWebErrors warns when
the estimated five-minute increase in server error notifications is at least
five; this is not an HTTP error rate. Both apply only to production. Staging
remains visible as down when intentionally stopped; do not alert on that.
No public metrics path, extra exporter, Grafana or Alertmanager changes.

## Work: delivery

```bash
pnpm deliver:infra
```

Before the first activation, deploy the approved metrics-enabled web release
to the selected environment using the regular deployment process, and verify:

```bash
curl -fsS http://127.0.0.1:7100/api/metrics | promtool check metrics
curl -fsS http://127.0.0.1:7100/api/metrics | grep '^pfc_web_ready 1$'
```

The initial Prometheus trust-anchor extension is a one-time operation.
Use the independently verified delivery digest and reviewed revision as
described in [server infrastructure](server-infrastructure.md). From the
newly extracted verified payload:

```bash
promtool test rules payload/infra/prometheus/tests/pfc-web.test.yml
sudo bash payload/infra/operator/install.sh --upgrade-prometheus
```

## Shared: install and update

On hosts with a legacy combined `/etc/prometheus/scrape.d/pfc.yml`, run
`sudo pfc-infra migrate --scope=prometheus --sha256='<SHA-256-from-Work>' --check`
and apply before per-environment operations.

```bash
sudo pfc-infra install --scope=prometheus --environment=production --sha256='<SHA-256-from-Work>' --check
sudo pfc-infra install --scope=prometheus --environment=production --sha256='<SHA-256-from-Work>'
sudo pfc-infra status --scope=prometheus --environment=production
sudo promtool check config /etc/prometheus/prometheus.yml
sudo systemctl reload prometheus
```

The scope validates the combined prospective config with all existing
non-PFC rules and jobs before publishing. The shared config lock coordinates
participating installers; coordinate legacy tools and manual reloads so
only one operator changes/reloads monitoring at a time. It never reloads
Prometheus or changes another project's files. A privileged reviewed YAML
artifact must not include secrets or external credential paths.

Verify reload success and target state via the local API (do not expose it
publicly):

```bash
curl -fsS http://127.0.0.1:9090/-/ready
curl -fsSG http://127.0.0.1:9090/api/v1/query --data-urlencode 'query=prometheus_config_last_reload_successful'
curl -fsSG http://127.0.0.1:9090/api/v1/query --data-urlencode 'query=up{job=~"pfc-web-(production|staging)"}'
curl -fsSG http://127.0.0.1:9090/api/v1/query --data-urlencode 'query=pfc_web_ready{job=~"pfc-web-(production|staging)"}'
```

Wait for at least two scrape intervals. Production must have up=1 and
readiness=1; staging up=0 is valid while stopped. Confirm rule groups and
production-only rule behavior in the Prometheus rules UI. Status checks
installed bytes and disk configuration, not the loaded configuration;
check the actual reload timestamp and success.

## Remove, roll back and recover

```bash
sudo pfc-infra disable --scope=prometheus --environment=production --check
sudo pfc-infra disable --scope=prometheus --environment=production
sudo pfc-infra rollback --scope=prometheus --environment=production --revision='<previous-full-Git-SHA>' --check
sudo pfc-infra rollback --scope=prometheus --environment=production --revision='<previous-full-Git-SHA>'
sudo pfc-infra recover --scope=prometheus --environment=production
```

These are separate operations, not a sequence. Disable only removes the
two owned files; it retains revision history. Reinstall a reviewed delivery
to enable again. Rollback selects a stored prior revision while active.
Recover restores the previous on-disk state after an interrupted transaction,
refusing unrelated changes. After any applied change, validate and reload
explicitly as above. Neither action changes database/application state,
historical Prometheus samples or the shared service configuration.

### Independent staging-only deployment and status

Staging can be installed without production. Use `--environment=staging` for the staging scrape revision; only production installs the production scrape and alert rules. A clean absent production scope reports `revision: null`, `drift: false`, `pending: null` with exit 0. An unmanaged production or legacy combined fragment, invalid metadata, unsafe path or unresolved migration is not a clean absence. Status does not initialize directories or create lock files.

Use the [controlled lifecycle-fixes trust-anchor upgrade](server-infrastructure.md#controlled-lifecycle-fixes-trust-anchor-upgrade) when upgrading the reviewed independent-lifecycle baseline. It does not change Prometheus fragments or reload the service.
