# Server Installation Runbook

Status: component-oriented reference procedure. Staging-only installation was exercised on Shared on 2026-12-30 (#110); production-only installation of the current lifecycle revision has not been exercised on Shared. This document is not deployment authorization.

Use the [decommissioning runbook](server-decommissioning.md) for the reverse lifecycle. Component runbooks own detailed contracts, prerequisites, recovery and validation. There is no global install command.

## 1. Select the installation boundary

Record the approved host, application, environment, port, hostname, database, exact Git revision, artifact identities and required components. Inventory existing resources and peer consumers before writes. Check host capacity, ports, shared services, ownership, DNS and TLS. Stop on conflicts or unknown state.

The current reference application is `web`. On Shared, staging uses port 7101 and `pfc_staging`; production uses port 7100 and `pfc_prod`. Select either independently; never provision the other implicitly. The examples below select staging only. Production requires its own approval and the corresponding production identities and deploy entry point.

## 2. Deliver and bootstrap the selected environment

Follow [server infrastructure](server-infrastructure.md) for trusted delivery and [production deployment](production-deploy.md) for bootstrap prerequisites. Its historical staging-then-production sequence is not a requirement to install both environments.

On Work, from a reviewed clean committed revision:

```bash
pnpm deliver:infra --host=shared --revision='<full-Git-SHA>'
```

On Shared, verify the archive against the independently recorded Work digest and extract into a new private payload directory as described in the infrastructure runbook. Set `revision` and `digest` to the approved full Git SHA and archive SHA-256. Run each check separately, review its output and obtain apply approval before the corresponding mutation.

For a fresh staging environment only:

```bash
sudo bash payload/infra/bootstrap.sh --environment=staging --app=web --port=7101 --check
sudo bash payload/infra/bootstrap.sh --environment=staging --app=web --port=7101 --apply
```

Install the trusted operator for initial bootstrap using the infrastructure runbook:

```bash
sudo bash payload/infra/operator/install.sh --environment=staging
sudo pfc-infra --help
```

On an existing host, inspect the shared operator and peer consumers first. Do not overwrite an existing trusted anchor through bootstrap; use only the applicable reviewed upgrade path. Follow the component prerequisites for provisioning an additional environment.

Adopt the selected environment and, when required and separately approved, the shared operator scope:

```bash
sudo pfc-infra install --environment=staging --revision="$revision" --sha256="$digest" --check
sudo pfc-infra install --environment=staging --revision="$revision" --sha256="$digest"
sudo pfc-infra install --scope=operator --revision="$revision" --sha256="$digest" --check
sudo pfc-infra install --scope=operator --revision="$revision" --sha256="$digest"
sudo systemctl daemon-reload
sudo pfc-infra status --environment=staging
sudo pfc-infra status --scope=operator
```

Review service contracts, pending operations and drift. No application activation or database creation is implicit.

## 3. Provision database and deploy Web

Follow [server database](server-database.md) for database creation, roles, migration, seeds and content. For the selected new staging database:

```bash
sudo pfc-db-create --db=pfc_staging --check
sudo pfc-db-create --db=pfc_staging
```

On Work, build and deliver the approved exact application and DB toolkit releases:

```bash
pnpm build:linux --app=web
pnpm build:db:linux
pnpm deliver --app=web --host=shared --release='<web-release-id>'
pnpm deliver:db --host=shared --release='<db-release-id>'
```

Verify both delivered archives against Work checksums and review their revision identities. On Shared:

```bash
sudo pfc-staging-deploy --release='<web-release-id>' --check
sudo pfc-staging-deploy --release='<web-release-id>'
```

Review the selected DB toolkit, database identity, migration plan and backup requirement before apply. For production use the documented production deploy contract, not a staging command. Verify loopback liveness, readiness and version before enabling ingress. Seed or import only approved content.

## 4. Install ingress and monitoring independently

Follow [Nginx](server-nginx.md) and [Prometheus](server-prometheus.md). On a fresh staging-only installation with the compatible trusted anchor:

```bash
sudo pfc-infra install --scope=nginx --environment=staging --revision="$revision" --sha256="$digest" --check
sudo pfc-infra install --scope=nginx --environment=staging --revision="$revision" --sha256="$digest"
sudo pfc-infra status --scope=nginx --environment=staging
sudo nginx -t
```

Reload Nginx only after validation and separate approval. Verify the selected public hostname, TLS, indexing policy and protected internal endpoints.

```bash
sudo pfc-infra install --scope=prometheus --environment=staging --revision="$revision" --sha256="$digest" --check
sudo pfc-infra install --scope=prometheus --environment=staging --revision="$revision" --sha256="$digest"
sudo pfc-infra status --scope=prometheus --environment=staging
sudo promtool check config /etc/prometheus/prometheus.yml
```

Reload Prometheus only after validation and separate approval; verify the intended target and metrics. For legacy combined configuration, follow the reviewed migration procedure rather than installing duplicate fragments. Do not install or monitor an unselected peer.

## 5. Backup and external dependencies

Follow [backup](server-backup.md) and [backup monitoring](server-backup-monitoring.md) for the separately approved production schedule and monitoring scopes. Do not install production timers or backup alerts for a staging-only deployment. Staging ordinary backups are manual; verify applicable backup prerequisites before use. Offsite backup and recovery remain separate contracts.

Review DNS, TLS, tunnels, access and deployment credentials independently. Reuse shared services without changing their global configuration or unrelated projects. External mutations require their own approval.

## 6. Acceptance and handoff

Record the exact installed revisions, runtime release, database identity, service activation and boot policy, public and internal health, monitoring targets, backup policy and peer/shared health. Check for drift, pending operations, unexpected listeners and failed units. Confirm that unselected environments remain absent and that no unexpected alerts were introduced.

If a check fails, stop and use the affected component's recovery procedure. Do not blindly rerun bootstrap or overwrite existing state. Record residuals and obtain owner acceptance.
