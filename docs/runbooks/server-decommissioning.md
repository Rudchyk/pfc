# Server Decommissioning Runbook

Status: draft outline; not executable. Do not perform retirement using this outline.

Follow the [canon](../agents/decommissioning.md) and [implementation plan](../plans/decommissioning.md). Populate exact commands and identities only after implementation and verification in #108–#114.

## Preflight and preview

Record approved environment, host, database/role identity, active revisions, inventory, dependencies, peer baseline, retained/deleted resources and plan digest. Stop on unknown ownership or drift. Discovery must not write.

## Freeze, quiescence and archive

Obtain separate freeze approval. Verify durable freeze, drained writers and preserved backup access. Capture final archive, verify protected offsite readback and isolated restore. Refer to [database](server-database.md) and [backup](server-backup.md) runbooks for existing primitives, not retirement authorization.

## Approved removal

Require fresh owner approval bound to plan, archive and restore evidence. Remove only approved environment resources; preserve peer configuration. Refer to [infrastructure](server-infrastructure.md), [Nginx](server-nginx.md), [Prometheus](server-prometheus.md) and [backup monitoring](server-backup-monitoring.md) for component contracts. Existing whole-scope disable commands are not a safe single-environment retirement procedure.

Before detaching a single environment on a host with legacy combined Nginx/Prometheus configuration, run `pfc-infra migrate --scope=nginx` and `pfc-infra migrate --scope=prometheus`. Then preview and apply non-destructive service/ingress/monitoring detachment with:

```bash
sudo pfc-infra uninstall --app=web --environment=<staging|production> --host=<hostname> --check
sudo pfc-infra uninstall --app=web --environment=<staging|production> --host=<hostname> --plan-digest='<planDigest>'
```

`web.env`, `apps/web/current`, `apps/web/releases/`, `shared/data/web/`, and `infra/revisions/` remain preserved until the `#109` archive/recovery gate is satisfied. Retire database and dedicated roles using the future separate retirement contract (#111). Remove external resources only after separate approval and ownership proof (#112). Remove operator tooling last.

## Interruption and recovery

Stop on unexpected state; preserve journal and evidence. Re-discover before resuming. Do not blindly retry or recreate resources. Recovery requires a separate approved fresh target and verified archive.

## Final verification

Verify exact resource absence, peer/shared health, loaded configuration, expected alert state and independent archive accessibility. Record residuals and obtain owner acceptance separately for target and production. Runnable commands and acceptance evidence remain pending.
