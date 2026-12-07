# Production Infrastructure Implementation Plan

This optional blueprint extends the [Linux build plan](linux-build.md). Adopt concrete components only when the target environment requires them. Keep project-specific configuration in the application repository and host-wide infrastructure in its shared infrastructure repository.

## Architectural decision (#37)

- Build once; deliver the approved artifact unchanged. Each application has separate immutable releases and an active pointer. Never rebuild or install workspace dependencies on the destination host.
- Package project-owned infrastructure from a committed Git revision separately from application artifacts. Retain immutable revisions, a manifest, checksums and target ownership. Distinguish the Git source, activated infra revision, installed files, loaded configuration and running process. Report drift without silently repairing it.
- Keep runtime configuration, credentials, persistent state and backups outside both artifacts. A shared host owns port allocation, base OS/runtime prerequisites and shared services. A project owns its own service units and project-specific settings.
- Use stable application-specific service names and active paths. Separate runtime and deployment identities; neither the running application nor an untrusted upload may modify the installed service, the release pointer or privileged installer.
- Start with local operator-initiated SSH delivery; separate transport from the server installer. Record the resolved target and exact revision; allow documented, overridable defaults for manual transport (newest verified published artifact), pin target/revision explicitly for CD, reject invalid artifacts without fallback, serialize conflicting operations, expose useful exit codes and machine-readable results. A future CD integration invokes this same approved interface.
- Separate staging and production by environment-specific runtime accounts, directories, release pointers, installed service files, private env files, databases and port allocation. Deploy the same approved artifact to both; validate staging first before promoting that exact release. No scheduled production backup or production backup alerting for staging by default; retain existing migration safety and data isolation rules.
- Application and infrastructure activation are independent; neither rebuilds or installs the other implicitly. Validate compatibility, track actual process/revision state, verify health, and restore only a known-compatible previous release on failure. Database migrations and rollback remain separately authorized operations.

## Incremental adoption

1. **Systemd reference (#39):** choose a service identity, stable path, entrypoint, private environment file and host-assigned loopback port (for an HTTP application). Validate the unit and configuration before restart; verify lifecycle, logs, binding and health in an authorized Linux environment. Run with only the required privileges and writable paths. The production reference is not a local smoke runner. Provide an explicit environment-scoped initial bootstrap check/apply workflow that validates the host, account, paths, port and managed files, creates only missing project-owned prerequisites and refuses drift. It must not activate releases, reload services, provision databases or grant deployment credentials. Keep bootstrap distinct from the revision installer.
2. **Application deployment (#54):** define the transfer, checksum/provenance and safe extraction, immutable release layout, atomic pointer switch, health and revision verification, recovery and explicit status/rollback. Handle first installation and interrupted deployment; keep per-app contracts including non-HTTP workers.
   - **Server DB (#66):** independent explicit provisioning, owner/runtime roles, checksummed migration artifact, actual target identity, approved plan and existing ledger/lock/backup gate. No implicit migrations during web activation. See [server database runbook](../runbooks/server-database.md).
3. **Infrastructure deployment (#55):** define the package manifest, allowed target mapping, ownership, independent revisions, validated installation, reload/restart plan (no implicit application deployment), drift reporting and rollback. Bootstrap a trusted installer separately from untrusted uploads. Validate actual installed files and effective service configuration.
4. **Reverse proxy (#38), backup (#40), metrics (#41) and rules (#42):** extend the project-owned infra source using the same contract. Keep shared host configuration and central monitoring ownership separate.
5. **CD (#56, optional):** call the same deployment interface using approved environment gates, credentials and explicit artifact identity. Do not enable unattended production deployment by default.

## Verification and acceptance

Use deterministic isolated checks and target-compatible runtime validation. Test normal and failure behavior, including incorrect configuration, a failed startup, binding, intentional stop, restart policy, journal visibility, and drift. A syntax check is not proof that a service actually starts. Verify that a process runs as its intended account from the intended artifact; health checks must match the app and not access an unapproved database. Confirm application operations requiring writes under the chosen hardening. Record evidence in each issue, not the operator instructions. Keep production operations, real database access and merge/closure subject to separate owner approval.

The PFC reference implements the Web unit, configuration guard, initial host bootstrap and a separate application delivery/installation/activation CLI. Infrastructure revision lifecycle remains independent. See the repository README for concrete prerequisites and operator commands and the [deployment runbook](../runbooks/production-deploy.md) for initial host provisioning and verification.

## HTTP health and artifact identity (#57)

An HTTP application exposes separate process liveness, dependency readiness and immutable release identity endpoints. The deployment workflow checks all three against the intended loopback port and compares the running identity to the selected release before accepting activation. Do not use dependency readiness as a process restart trigger. A non-HTTP worker requires its own explicit health contract.

- Liveness is cheap and independent of database or network dependencies.
- Readiness fails closed on unavailable or unverified critical dependencies, with a bounded check, bounded concurrency and sanitized responses. DB-free smoke is never deployment-ready. Schema/migration acceptance remains a separate deployment gate.
- Build-time packaging embeds the application name, full committed source revision and release ID beside the runtime entrypoint, inside the checksummed artifact. Runtime never infers identity from the checkout, environment variables or the active release pointer. Missing or malformed identity is unavailable.
- Technical endpoints are non-cacheable, contain no secrets or diagnostic internals, and remain private by default. Reverse proxy enforcement belongs to #38; deployment integration belongs to #54; metrics belong to #41. No separate startup probe is needed unless an application introduces a prolonged initialization phase.
