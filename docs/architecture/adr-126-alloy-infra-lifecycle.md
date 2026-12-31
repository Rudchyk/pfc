# ADR 126 — Independent Alloy fragment lifecycle

Status: owner-approved design, implementation acceptance pending.
Issue: [#126](https://github.com/Rudchyk/pfc/issues/126).

## Decision

Extend the existing infrastructure publisher, independently trusted manifest
and `pfc-infra` operator for one selected environment. #110's protected revision
storage, independent environment identity, shared locking and recoverable
publication remain the reference. Neither a second installer nor a project
collector is introduced. Both environments use the same manager. New bundles
include both fragment definitions; reference-only historical bundles retain
their exact earlier manifest structure.

The shared collector makes reload a host-wide action. Each scope retains a
durable pending operation until an explicit activation acknowledges the validated
combined configuration. Last acknowledged and on-disk revision are distinct.
Unknown drift fails closed; recovery restores only recognized owned bytes and
requires another explicit activation rather than silently reloading. All Shared
writers must honor the same lock and pending marker contract, including the
period between prepare and activate. Shared package, base, other project files,
runtime configuration, positions, retention and permissions are not PFC-owned.

## Scope and verification

The reusable pattern is artifact integrity, trusted scope mappings, protected
state, read-only preview, atomic publication, whole-directory native validation,
serialization, durable recovery and explicit activation. The concrete PFC
reference defines trusted host/identities, file paths, log fields and labels.
The universal logging canon remains vendor- and project-neutral.

Staging is mandatory for final reference acceptance; production-only and
staging-only lifecycle behavior must be established in isolated fixtures.
Production activation is separately authorized and is not part of this task.
See the [server Alloy runbook](../runbooks/server-alloy.md) for the precise
operational contract and remaining preflight/acceptance gates.
