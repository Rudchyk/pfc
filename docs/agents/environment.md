# Environment Configuration

## Canonical File Structure

The repository root and each application under `apps/`
use the following environment files:

| File              | Required | Purpose                            |
| ----------------- | -------- | ---------------------------------- |
| `.env.example`    | Yes      | Environment configuration template |
| `.env.local`      | No       | Local environment configuration    |
| `.env.qa.example` | Yes      | QA configuration template          |
| `.env.qa.local`   | No       | Local QA configuration             |

Shared environment configuration belongs to the repository root.

Application-specific configuration belongs to the corresponding
application directory.

Shared packages under `packages/` must not maintain their own
environment files.

## Environment Loading

- Use native framework environment loading where available.
- Use `dotenv-cli` when explicit environment loading is required.
- Use `process.env` to access environment variables.
- Do not implement custom environment loaders.
- Do not load environment files inside shared packages.
- Use the same variable name for the same purpose in every independent environment file (for example, `DATABASE_URL`). Load one database profile at a time, never merge development, QA, staging or production files. Shared and application-specific configuration may coexist only within the same environment; do not duplicate keys in files loaded together.
- Keep daily development, build, and test commands concise.

## Turborepo

- Use global `envMode: loose`.
- Do not enumerate environment variables solely for propagation.
- Review environment-dependent cache inputs before enabling task caching.

## Build and Runtime

- Keep build commands independent of deployment environments. One artifact must run staging, isolated staging-test and production with the same runtime configuration keys and business logic. Do not require a deployment-name variable or use framework mode (`NODE_ENV`) as environment identity. Default local release startup without a runtime file to explicit DB-free smoke using a runner-owned switch; an explicit runtime file missing required configuration must fail, not silently become smoke.
- Local artifact runners may accept only expressly approved isolated staging/test runtime targets, not production or working development credentials. Runtime credentials and exact target identity must be validated independently of development profiles. For isolated local staging/test, one explicit configuration file may serve both DB CLI and the release runner; use a loopback database URL and adapt only its host to the approved container-to-host address in the runner without modifying the file. Separate privileged server administration credentials from runtime credentials. Production provisioning and access require separate approved server procedures.
- Do not introduce OS-specific build commands without necessity.
- Inject runtime configuration through the execution environment. For an approved standalone release runner, select a private runtime env file explicitly by absolute or repository-relative path; keep it outside source control (prefer outside the repository or an explicitly ignored private runtime directory). Use a portable plain key/value contract appropriate to the deployment service and do not require code changes to add environment names. Keep these operator files separate from the canonical development and integration-test configuration files.
- Do not embed runtime secrets into build artifacts.
- Use framework-specific public prefixes only for non-sensitive values.
- Treat public build-time variables as part of the build configuration.

## QA and Testing

- Load QA configuration for explicitly named integration and staging-test database targets, using the same keys as development. DB CLI uses the development profile for local staging and the QA profile for local staging-test by default; an optional explicit file path may select independent credentials matching the target or its approved family base. Keep application runtime files separate and explicitly selected; never merge database profiles.
- Never load QA configuration during ordinary development or builds.
- Unit and component tests must not require real service credentials.
- Integration and E2E tests must use explicitly selected test resources.
- Never fall back to development or production databases.

## Security

- Commit environment templates only.
- Never commit local environment files or actual secrets.
- Never expose secrets through logs, client bundles, or error messages.
- Never print the entire process environment.
- Environment configuration does not authorize access to databases
  or external services.

## Verification

Run:

    pnpm env:check

The command verifies canonical environment file names,
locations, and required templates.

It must not inspect variable names, values, or file contents,
load environment configuration, or access external services.

Application-specific configuration validation is the responsibility
of the corresponding application.
