## Canon and Reference Implementation

- The rules in `docs/agents/` MUST be reusable across projects. Use project-neutral conventions and explicit placeholders for project-specific identifiers. Resolve placeholders from the actual project's approved configuration before executing commands.
- Keep concrete reference implementation names, commands and implementation-specific values in the operator README or implementation documentation. Do not mistake a reference example for a universal requirement.
- Treat `docs/plans/` as optional implementation blueprints. Consult the applicable plan only when its scope is selected by the project owner; adapt it to the actual project brief without weakening applicable agent rules. Demonstration routes and synthetic business examples are reference fixtures, not mandatory product features.

## Issues

- Before creating, updating, or closing issues, follow
  [GitHub Issue Management](docs/agents/github-issues.md).

## Git

- Before creating or switching branches or selecting a pull request target, follow
  [Git Branching & Naming Convention](docs/agents/git-branching.md).

## Formatting

- Before creating, modifying, or formatting files, follow
  [Code and Documentation Formatting](docs/agents/formatting.md).

## Linting and Git Hooks

- Before linting, configuring quality checks, or committing changes, follow
  [Linting and Git Hooks](docs/agents/linting.md).

## Build Readiness and Artifacts

- Before build, pull request or merge verification, run the project-wide quality gate `pnpm check`. Follow [Build and Runtime](docs/agents/build.md) for the gate, isolated target-compatible builds and artifact verification.

## Architecture

- Follow [Architecture and Module Boundaries](docs/agents/architecture.md) for data and contract ownership, dependency direction, runtime boundaries and significant architecture decisions; adapt the topology to the actual project brief.

## Application Security

- Follow [Application Security](docs/agents/security.md) for all projects; apply relevant controls to the actual trust boundaries and features without making optional implementation plans mandatory.

## Logging

- Follow [Logging and Centralized Log Collection](docs/agents/logging.md) for operational event contracts, privacy-safe collection, ownership, resource limits and verification. Centralized collection is an owner-selected capability.

## Production Incidents

- Follow [Production Incident Management](docs/agents/incident-management.md) for authorized read-only triage, evidence-based diagnosis, controlled recovery and verification of deployed incidents.

## Project Decommissioning

- Before planning or executing project retirement, archival or recovery, follow [Project Decommissioning, Archival and Recovery](docs/agents/decommissioning.md).

## Environment Configuration

- Before proposing or implementing any environment configuration changes, follow the [Environment Configuration](docs/agents/environment.md) rules.

## Database

- Before proposing or implementing database changes or accessing a database, follow
  [Database Configuration and Operations](docs/agents/database.md).

## Seed Data

- Before defining or operating seed data, follow [Seed Data Lifecycle](docs/agents/seeds.md).

## Content Import

- Follow CMS-first: keep real content out of Git; track only explicitly approved synthetic import examples.
- Before preparing or importing content, follow [Content Import Lifecycle](docs/agents/content-import.md).

## Testing

- Before adding, changing or running tests, follow [Testing](docs/agents/testing.md).

## Technical SEO

- Before implementing or changing public-page semantics, metadata, structured data, canonical URLs or indexing policy, follow [Technical SEO and Structured Data](docs/agents/seo.md).

## Package Scripts

- Keep `package.json` scripts minimal, stable and reusable. Add scripts only for canonical recurring workflows that provide a meaningful repository-wide or workspace-level entry point.
- Reuse existing commands and native CLI arguments, filters or file paths for scoped checks and one-off operations. Do not add task-specific, temporary, redundant or narrowly scoped scripts merely to run a check.
- Before adding a script, inspect existing scripts and tool capabilities; justify a new permanent entry point and obtain owner approval. Do not duplicate commands across workspaces unless required for orchestration.
