# Testing

## Suite boundaries

- Use Node's built-in test runner for pure logic and DB-free guards. Keep unit files beside the relevant source with the `.unit.test.ts` or `.unit.test.mjs` suffix.
- Use Vitest, jsdom and React Testing Library for React Client Components. Use `.component.test.tsx` and explicit include patterns.
- Reserve `.integration.test.ts` for real PostgreSQL integration tests and Playwright `.spec.ts` for browser end-to-end tests. Keep these outside unit/component discovery.
- Unit and component tests MUST NOT require database connections, secrets, real network requests, a running application or a production build. Do not load environment files. Mock external boundaries; do not invoke Server Actions or persistence from component tests.
- Keep synthetic fixtures deterministic and independent of application seeds, real CMS content and user data. Use the smallest data set that demonstrates the behavior.

## Test design and execution

- Test observable behavior, not private implementation details. Prefer accessible queries and realistic interactions over brittle selectors, snapshots and arbitrary sleeps.
- Preserve real components and relevant providers when practical; mock only external boundaries. Explicitly reset mocks, clean up rendered trees and restore modified global state between tests.
- Cover representative success, failure and boundary cases. Use specific assertions. Do not introduce arbitrary coverage targets or duplicate equivalent tests.
- Use explicit suite commands and scoped runs. The default test command runs only DB-free unit and component suites, without build or database prerequisites.
- For a specific test file, test name, workspace or diagnostic run, use existing runner arguments or direct project-local CLI commands (for example, `node --test <file>` or `pnpm --filter @pfc/web test:component <file> -t <name>`). Do not add permanent `package.json` scripts for individual tests, features, issues or temporary verification. Follow the root Package Scripts rules.
- Integration and end-to-end tests require separately approved execution and isolation rules. Follow [Database Configuration and Operations](database.md) before accessing any actual database.
- Keep test dependencies local to their owning workspace, pin versions and commit the package-manager-generated lockfile. Do not fabricate lockfile entries.
- Record the exact commands, tested revision, suite discovery and actual results. Report PASS, FAIL, NOT RUN and BLOCKED accurately; do not infer a successful suite from lint or typecheck.
