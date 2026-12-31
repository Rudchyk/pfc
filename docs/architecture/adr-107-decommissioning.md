# ADR 107: Environment-first decommissioning

Status: owner-approved architecture (2026-12-28); implementation pending.

Issue: [#107](https://github.com/Rudchyk/pfc/issues/107), parent [#106](https://github.com/Rudchyk/pfc/issues/106). [Owner acceptance](https://github.com/Rudchyk/pfc/issues/107#issuecomment-8159930427).

## Context

Independent audit #107.1 returned CONDITIONAL PASS at main revision `94fedb14dd8b92c977010416ab6889e1d810f0ff`. Existing component lifecycles are reusable, but whole-project archive/recovery, environment-safe removal, durable freeze and non-pristine database retirement are absent.

## Decision

- D01: environment-first retirement; project-wide resources remain until the last consumer is retired.
- D02: one verified recovery contract with protected manifest/digest, encrypted independent offsite copy and actual isolated restore before destructive approval.
- D03: durable scoped freeze, exact plan-bound approval, separate database retirement without force/cascade; existing disposable reset unchanged.
- D04: one normative canon, one optional implementation plan, one evolving operator runbook; reuse existing operators and avoid a parallel platform.

## Alternatives and trade-offs

Reject manual blanket cleanup because ownership and recovery cannot be proven. Reject extending disposable reset because it weakens an existing safety boundary. Reject a new orchestration platform or global server lock because existing components can be composed with minimal scoped state. Independent restore and approval add time and storage cost but prevent irreversible loss and peer disruption.

## Ownership, compatibility and recovery

The environment owns its runtime and data; project-wide assets follow last-consumer ownership; shared infrastructure remains under its existing authority. New retirement controls must preserve existing deployment and backup contracts outside frozen scope. Introduce guards incrementally and verify bypass paths. Before irreversible removal, recovery may resume normal operation only with owner authorization and verified state. After removal, recover from the accepted archive into an approved fresh target; no automatic destructive rollback.

See [canon](../agents/decommissioning.md) and [implementation plan](../plans/decommissioning.md). This ADR approves architecture, not server execution or final storage policy.
