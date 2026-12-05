# Testing

## Suite boundaries

- Use Node's built-in test runner for pure logic and DB-free guards. Keep unit files beside the relevant source with the `.unit.test.ts` or `.unit.test.mjs` suffix.
- Use Vitest, jsdom and React Testing Library for React Client Components. Use `.component.test.tsx` and explicit include patterns.
- Reserve `.integration.test.ts` for real PostgreSQL integration tests and Playwright `.spec.ts` for browser end-to-end tests. Keep these outside unit/component discovery.
- Release-level E2E must use an explicitly selected isolated staging-test runtime and its separate schema-only test database; do not use the staging manual-acceptance or production DB. Provision and clean fixtures only under test authorization, and stop other writers before integration runs.
- Unit and component tests MUST NOT require database connections, secrets, real network requests, a running application or a production build. Do not load environment files. Mock external boundaries; do not invoke Server Actions or persistence from component tests.
- Keep synthetic fixtures deterministic and independent of application seeds, real CMS content and user data. Use the smallest data set that demonstrates the behavior.

## Test design and execution

- Test observable behavior, not private implementation details. Prefer accessible queries and realistic interactions over brittle selectors, snapshots and arbitrary sleeps.
- Preserve real components and relevant providers when practical; mock only external boundaries. Explicitly reset mocks, clean up rendered trees and restore modified global state between tests.
- Cover representative success, failure and boundary cases. Use specific assertions. Do not introduce arbitrary coverage targets or duplicate equivalent tests.
- Use explicit suite commands and scoped runs. The default test command runs only DB-free unit and component suites, without build or database prerequisites.
- For a specific test file, test name, workspace or diagnostic run, use existing runner arguments or direct project-local CLI commands (for example, `node --test <file>` or `pnpm --filter <web-workspace> test:component <file> -t <name>`). Do not add permanent `package.json` scripts for individual tests, features, issues or temporary verification. Follow the root Package Scripts rules.
- Integration and end-to-end tests require separately approved execution and isolation rules. Follow [Database Configuration and Operations](database.md) before accessing any actual database.
- Keep test dependencies local to their owning workspace, pin versions and commit the package-manager-generated lockfile. Do not fabricate lockfile entries.
- Record the exact commands, tested revision, suite discovery and actual results. Report PASS, FAIL, NOT RUN and BLOCKED accurately; do not infer a successful suite from lint or typecheck.

## PostgreSQL integration

- Require separate owner DB authorization and an explicit local test-only target using the actual project's prefix (`<project>`) via `pnpm test:integration --db=<project>_test` (or an explicitly provisioned `<project>_test_<suffix>`). An explicitly provisioned `<project>_staging_test` uses the same QA file by default; optional `--env=<path>` selects a single file with an exact target or approved QA base `DATABASE_URL`. Never merge profiles or fall back to working credentials. Verify actual database identity before any test operation.
- Use the persistent test database for the stable integration branch. If an epic requires isolated database verification, explicitly select its temporary integration database using the parent issue suffix (for example, `pnpm test:integration --db=<project>_test_100`). Apply the epic revision's migrations separately; never migrate the persistent test database to an unmerged epic schema. Sub-tasks with divergent migrations or parallel writes require separately approved isolated targets. Follow [Database Configuration and Operations](database.md).
- Require current migrations and zero application rows before execution. Never automatically create, migrate, seed globally, reset or drop a database. Unexpected data is a blocker, not authorization to erase it.
- Run sequentially with the shared per-database advisory lock used by migrations and CLI backups; stop other writers and lifecycle operations. Do not acquire an outer lock around a runner that acquires its own lock. Use production persistence services and synthetic fixtures. Roll back or remove only allocated test identities and explicitly owned seeds in finally blocks, even when assertions or setup fail.
- Verify the empty baseline and unchanged migration ledger after every case and after the suite. Cleanup failure fails the run and blocks further cases. A process kill or lost connection may leave committed fixtures; report the blocker and request owner-directed recovery, never blanket cleanup.
- Keep database error output sanitized; never print credentials, raw SQL errors or unexpected data. Fault injection must be isolated and must not modify persistent schema or weaken production validation. Intentionally failed migration rehearsal databases are forensic checkpoints, not integration-test baselines; retain them unchanged until separately approved recovery or disposal. Follow the migration rehearsal and evidence rules in [Database Configuration and Operations](database.md).

## Release performance and accessibility audits

- Use a pinned project-local Lighthouse runner against the explicitly selected, already running, verified target-compatible Linux release. The audit command must not rebuild, start a development server, start/stop the runtime, migrate a database or silently fall back to another target. Verify release identity, checksum, running container, loopback port and approved runtime profile through non-secret metadata before collecting measurements. Reject missing, mismatched, redirected or incomplete targets/reports; never inspect or print environment secrets.
- Prefer a DB-free smoke baseline. A database-backed representative workload requires separate explicit authorization, an isolated staging runtime and deterministic synthetic data. Never target production or working databases. Audit normal representative routes only; intentional error/delay pages belong to separate functional verification.
- Compare distinct mobile and desktop profiles with stable conditions (same browser/tool versions, configuration, hardware and workload). Repeat each route/profile three times and evaluate the median of each metric. Keep individual HTML and JSON reports and an aggregate summary with release revision, profile, measurement settings and actual scores. Do not publish reports externally or commit generated output without owner approval.
- Distinguish pass, warning and failure thresholds in project-specific policy. Initial baseline, budgets and threshold changes require owner approval; do not impose a universal 100-point score. Fail the command for missing/incomplete or invalid results and violated mandatory thresholds. Record diagnostic warnings without failing the command. The laboratory results are not field Core Web Vitals; TBT is not INP, and automated accessibility scores are not proof of full accessibility compliance.
