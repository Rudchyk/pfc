# Server Decommissioning Runbook

Status: component-oriented procedure with explicit implementation gaps. Full automated retirement is not yet available. This document is not destructive authorization.

This is the reverse of [server installation](server-installation.md), not a global uninstall command. Follow the [canon](../agents/decommissioning.md) and [implementation plan](../plans/decommissioning.md). Component runbooks own detailed contracts. Do not substitute ad hoc deletion for a missing guarded operation.

## 1. Select the retirement boundary

Record the approved host, application, environment, database and roles, active revisions, inventory, dependencies, peer baseline, retained/deleted resources and plan digest. Classify environment-owned, project-owned, shared, external and unknown resources. Discovery must not write. Stop on unknown ownership, drift or pending operations.

Select staging or production independently. Preserve other applications, peer environments and shared services. Project-wide resources require last-consumer proof and separate approval.

## 2. Freeze, quiescence and archive

Obtain separate freeze approval. Verify durable deployment/writer freeze, drain ingress writers and jobs, and preserve backup access. Capture the final archive, seal its manifest, verify protected offsite readback and perform an isolated restore. Refer to [database](server-database.md) and [backup](server-backup.md) for existing primitives, not retirement authorization.

The full durable freeze, final archive and recovery contracts remain implementation gaps (#109, #113 and associated retirement work). Ordinary backups alone are not sufficient evidence. The owner previously authorized a one-time manual pilot cleanup without archival on 2026-12-30 (#106); that exception is not a reusable bypass of the current canon.

Obtain fresh destructive approval bound to the exact identities, plan, deletion list, archive and restore evidence. New writes or drift invalidate approval. Do not proceed through a blocked prerequisite.

## 3. Remove selected ingress

Follow [Nginx](server-nginx.md). On a host with legacy combined configuration, first complete the separately approved migration described in [server infrastructure](server-infrastructure.md). Never disable a combined scope to retire one environment.

For an approved staging retirement, after the preceding gates:

```bash
sudo pfc-infra disable --scope=nginx --environment=staging --check
sudo pfc-infra disable --scope=nginx --environment=staging
sudo nginx -t
```

Review check output before apply. Reload only after validation and separate approval. Verify the selected ingress is removed and peer routes remain healthy.

## 4. Remove selected monitoring and scheduled jobs

Follow [Prometheus](server-prometheus.md). Migrate legacy combined scrape configuration first if necessary. For staging:

```bash
sudo pfc-infra disable --scope=prometheus --environment=staging --check
sudo pfc-infra disable --scope=prometheus --environment=staging
sudo promtool check config /etc/prometheus/prometheus.yml
```

Reload only after validation and separate approval. Verify the selected target is absent and peer targets remain healthy.

For production retirement, use the production-specific [backup monitoring removal procedure](server-backup-monitoring.md) after archive acceptance. Stop the production backup schedule and drain active backup jobs under the [backup contract](server-backup.md). Do not remove shared backup tooling or retained archive data. Full backup-scope retirement must be checked against its actual supported operations; stopping a timer is not complete removal. Staging-only retirement must not touch production timers or alerts.

## 5. Retire application, database and environment

The following boundaries must mirror installation. They are not executable CLI examples until their guarded contracts are implemented and verified.

- Web: stop and retire the selected service, releases, runtime configuration and application-owned paths. Symmetric application uninstall is deferred in #110 until archive and recovery acceptance. Service stop or release rollback is not uninstall.
- Database: retire the exact selected database and dedicated roles after dependency and writer checks (#111). Preserve the existing disposable-only drop restrictions. Do not use generic force or cascade deletion.
- Environment: remove only verified environment-owned systemd files, accounts, directories and revision state after all consumers are retired. Full environment cleanup remains part of #110; disabling ingress or monitoring alone does not complete it.

Preserve a durable checkpoint outside paths scheduled for removal. Stop at missing contracts; do not invent commands or silently fall back to recursive deletion.

## 6. External dependencies and shared operator

Review DNS, tunnels, access, deploy credentials and other external dependencies (#112). Remove only separately approved owned resources. Preserve shared services and any dependencies still needed by a peer.

Remove shared operator tooling last, after proving no remaining consumers and independent recovery. A complete guarded operator uninstall remains a #110 implementation gap. Do not remove the operator merely because one environment is retired.

## 7. Interruption and final verification

Stop on unexpected state; preserve journals and evidence. Re-discover before resuming. Do not blindly retry irreversible operations or recreate removed resources. Use the affected component's documented recovery procedure; project restore requires a separately approved isolated target.

Verify exact resource absence, peer/shared health, loaded configuration, expected alert state and independent archive accessibility. Preserve historical telemetry under shared retention. Record retained resources, unresolved gaps and owner acceptance separately for each environment. The previous manual pilot cleanup and staging redeployment do not constitute acceptance of automated retirement.
