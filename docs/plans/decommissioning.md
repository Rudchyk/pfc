# Decommissioning Implementation Plan

This optional blueprint implements the [decommissioning canon](../agents/decommissioning.md) for the PFC reference environment. See [ADR](../architecture/adr-107-decommissioning.md). It is not authorization to operate on a server.

## Baseline and boundaries

Audited main: `94fedb14dd8b92c977010416ab6889e1d810f0ff`. Existing infrastructure revisions, release activation/recovery, database backup/restore and monitoring disable mechanisms are reusable. Nginx and Prometheus scopes span both environments; the existing database drop is restricted to pristine initial staging. Full retirement and independent archive recovery are not implemented.

## Implementation contracts

- Inventory: exact host/environment, active revisions, resource IDs, dependencies, ownership, peer baseline and unknowns. Discovery performs no writes, including lock-file creation.
- Plan: versioned inventory reference, retained/deleted sets, dependency order, expected state and digest. Apply revalidates identities and drift.
- Freeze and journal: durable environment-scoped state outside removed paths; enforce across supported privileged entry points and jobs. Reuse component locks with documented acquisition order. Record irreversible checkpoints and reconcile partial state.
- Archive: reuse dump/catalog/checksum and artifact validation primitives. Seal manifest, preserve migration evidence, persistent content, recovery configuration and protected secrets. Verify encrypted offsite readback and isolated restore of the same archive. #97 may supply transport after acceptance; an equivalent approved destination is allowed.
- Removal: extend existing operator boundaries for exact units, timers, releases and owned accounts. Use reviewed environment-aware Nginx and Prometheus revisions preserving the peer; validate and reload shared services. Retire backup telemetry deliberately without deleting historical data.
- Database: separate retirement path with cluster/OID/role identity, quiescence, dependency checks and durable partial completion. Do not weaken disposable reset.
- External assets: verify provider IDs and remaining consumers before separately approved cleanup. Operator removal is last; preserve independent recovery instructions and tools.

## Delivery and acceptance

- #108: actual inventory and target identity.
- #109: final archive contract and approved offsite pathway; coordinate schema with #113.
- #110: server/application removal, environment-aware configuration, freeze and journal.
- #111: guarded database and role retirement.
- #112: external dependencies and access.
- #113: isolated recovery from the preserved copy.
- #114: combined safety tests, including existing Python infra suites, DB-free checks, isolated PostgreSQL and promtool validation.
- #115: target retirement only after #108–#114 acceptance and exact owner approval.
- #116: independent production approval after target acceptance.
- #117: final evidence and owner closeout.

## Audit traceability

- F01: archive and recovery (#109/#113).
- F02: peer-preserving Nginx/Prometheus (#110).
- F03: independent database retirement (#111).
- F04: freeze and no resurrection (#110/#111/#114).
- F05: runtime and operator teardown (#110).
- F06: actual ownership (#108/#112).
- F07: no-write discovery, idempotency and interruption (#110/#114).
- F08: explicit Python and promtool gates (#114), in addition to the canonical repository gate.

## Deferred decisions

Actual target identity, archive destination, retention, secret recovery/rotation, external removal permissions and log policy require discovery and owner approval. CLI syntax, storage paths and concrete lock ordering remain implementation decisions. No permanent scheduler or new framework is required solely for final archival.
