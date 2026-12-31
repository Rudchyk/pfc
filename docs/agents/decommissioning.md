# Project Decommissioning, Archival and Recovery

## Applicability and ownership

- Retirement is an explicitly authorized lifecycle operation, not a deployment rollback, incident recovery or disposable database reset.
- Resolve project, environment, host, database and provider identities from approved configuration and actual inventory. Classify resources as environment-owned, project-owned, shared, external or unknown. Unknown ownership blocks removal of the affected resource.
- Retire environments independently. Remove project-wide resources only after verifying that no remaining consumer depends on them. Never remove shared infrastructure or historical telemetry as a shortcut.
- Follow [Architecture](architecture.md), [Database](database.md), [Security](security.md) and [Testing](testing.md). Apply only relevant resource categories.

## Component and environment independence

- Install, operate and retire an explicitly selected application component and environment. An application is not the entire project; other applications and environments may be absent or independently provisioned.
- Optional environments MUST NOT be implicitly created, enabled, monitored, or required by installing or operating another environment. Provision only the selected component and its declared dependencies.
- Prefer separately managed service units, ingress configuration, monitoring targets, runtime configuration, and persistent paths for each component and environment. A shared rule or dependency is acceptable only when its ownership, consumers, and behavior with absent peers are explicit.
- Uninstall mirrors the selected installation boundary. Remove only the selected component/environment's verified resources. Shared infrastructure and other components remain until last-consumer ownership and separate removal approval are established.
- Migrate legacy combined configurations with validated, peer-preserving transitions; avoid duplicate ingress or scrape targets, unknown drift, and unsupported historical revisions. An intentionally absent environment is not an outage.

## Lifecycle and authorization

1. Discover resources without writes; record exact identities, dependencies, ownership evidence and peer baselines.
2. Produce a reviewable plan identifying retained and removed resources, recovery requirements and a trusted plan digest. Planning MUST NOT mutate target resources.
3. Obtain explicit approval for freeze and quiescence. Persist an environment-scoped freeze across restarts; enforce it at supported privileged deployment, provisioning, migration, restore and scheduled writer entry points. Permit only narrowly authorized retirement and recovery operations.
4. Stop ingress writers and jobs, drain in-flight work, and verify quiescence while preserving backup access.
5. Capture the final archive and seal its manifest. Verify an independent protected offsite copy and perform an actual isolated restore from that copy.
6. Obtain separate destructive approval bound to exact project, environment, host, database identity, plan and archive digests, deletion list and restore evidence. Drift or new writes invalidate approval.
7. Remove only approved resources in dependency order. Preserve peer environments, validate shared configuration before reload, retire dedicated database roles only after dependency checks, and remove external access only with separate approval.
8. Remove operator tooling last, after proving independent recovery and absence of consumers. Verify absence of retired resources, peer/shared health, expected alert state and archive accessibility. Record evidence and obtain owner acceptance.

## Archive and recovery

- Preserve irreplaceable data, database dumps and migration evidence, persistent content, recovery-critical configuration, permissions and exact artifact identities. Retain artifacts or prove reproducibility independently.
- Use a versioned manifest with exact identities, revisions, timestamps, inclusion/exclusion rationale and file checksums. Record the trusted manifest digest independently. Keep archives outside ordinary backup retention and paths scheduled for removal.
- Encrypt sensitive material and preserve independent key recovery or approved credential reissuance. Never expose secrets in manifests, logs or Git. Agree storage, retention and access policy before archival.
- Restore to a new approved isolated target; verify integrity, schema, permissions, runtime health and identity. Never overwrite a live resource. Recovery is separately authorized; enable ingress and normal deployment only after acceptance.

## Execution safety

- Fail closed on identity mismatch, drift, unresolved dependencies, pending operations, invalid archive, failed restore or concurrent writers. Use existing locks with a deterministic hierarchy; do not lock unrelated projects.
- Preserve disposable reset restrictions. Use a distinct database retirement contract; prohibit generic force/cascade deletion.
- Use exact owned paths and resource IDs, reject unsafe links and path traversal, and verify privileges. No broad recursive deletion or name-only ownership inference.
- Persist a durable checkpoint outside removed paths. On interruption, re-discover and reconcile exact state before resuming; never blindly retry irreversible operations or automatically recreate removed resources.
- Verified completed operations may be no-ops; unknown or partial state requires inspection. Preserve historical logs and metrics under their existing retention policy.
- Test wrong targets, shared dependencies, corrupt archives, failed restores, concurrent operations, drift, interruption, repeat invocation, unsafe paths, secret exposure and unintended resurrection using isolated fixtures. Never perform destructive tests against real shared resources.
