# Build and Runtime

## Quality gate

- Provide a single canonical root command, `pnpm check` for pnpm projects, composing existing repository-wide environment structure, formatting, lint, type checking and DB-free unit/component checks. Adapt this contract to the actual stack; do not duplicate suites already included by another check.
- Cover all owned supported source, configuration and documentation, including unchanged files; ignore only justified generated, dependency and private paths. Follow [Formatting](formatting.md), [Linting](linting.md), [Environment](environment.md) and [Testing](testing.md).
- Stop on any nonzero exit status. Never autofix, silently bypass failures, load secrets, access a database, apply migrations, create backups or start a production build in the quality gate. Generated type information and caches are permitted; tracked source must not be rewritten by the gate.
- Require a successful full gate on the actual source revision before build, pull request and merge verification. Local staged-file hooks are not sufficient.
- Retain scoped checks for development and separate explicit integration/E2E commands; actual service access requires separate authorization.

## Development and release gates

- Before final task acceptance/commit and PR/merge, verify the full quality gate and a successful native build; run relevant integration tests separately on explicitly approved isolated resources. Do not turn full checks into a staged-file hook.
- A native build or native production start is a diagnostic check, not evidence of target-compatible release readiness. Do not require an additional native compilation just to produce a release from an already accepted revision.
- Provide a concise canonical release command (for example, `pnpm build:linux`) when a recurring target-compatible build workflow is approved. Require a clean checkout and identify the exact committed revision; do not implicitly build uncommitted changes.
- Final release acceptance requires smoke testing of the exported artifact and applicable E2E/Lighthouse checks against that artifact running in production mode with explicit approved runtime configuration. Development-mode or native runs are useful diagnostics but do not replace release acceptance. Use stable measurement conditions and isolate test resources.
- Provide a concise canonical local release start command (for example, `pnpm start:linux`) when an isolated target-compatible runtime is approved. Default to the newest published release by canonical UTC timestamp, allow explicit release selection by name, and verify its revision and checksum before execution; refuse missing, ambiguous or invalid selected releases without fallback. Then mount the artifact read-only and run without source or workspace dependencies. Use loopback binding by default and remove only the temporary runtime on shutdown. Do not rebuild or mutate the selected release.
- Load only the expressly selected runtime env file by path via the approved environment mechanism, defaulting to synthetic smoke configuration if no file is specified. Do not hardcode environment-name aliases or merge development and QA files. Reject missing or invalid explicit files without fallback. Forward only approved application runtime keys, never entire configuration files or unapproved credentials. QA must be explicit; no fallback to working resources.
- Name recurring release-level E2E and Lighthouse commands distinctly (for example, `pnpm test:linux:e2e` and `pnpm test:linux:lighthouse`); target the running verified artifact, not a development server. Implement these commands only when their workflows are approved.
- Build once and deploy the same verified artifact, without recompilation on the destination host.

## Build boundaries

- Agree on the target operating system, CPU architecture, libc/system libraries, runtime and artifact format before claiming compatibility. Use a pinned supported runtime and package manager with a frozen lockfile.
- Build the approved committed source revision, without untracked local configuration, backups, private data or generated host artifacts. Copy only required inputs. Never pass runtime secrets via build args, environment files or image layers.
- Run the complete quality gate within the isolated builder before scoped compilation; prevent network access after dependencies are available where supported. Build must not access databases or apply migrations.
- A builder container does not imply a containerized runtime. Select the simplest artifact and runtime contract appropriate to the approved deployment environment.
- Export the complete application artifact, including required native dependencies, assets and relative links, using a format that preserves target filesystem semantics. Store release artifacts under an application-specific directory, using a Git-ignored `releases/` default and a documented root environment override (for example, `RELEASES_DIR`). Resolve relative paths from the repository root; restrict in-repository destinations to the ignored release directory and reject redirects into owned source or configuration. Use a unique revision-linked identity and SHA-256 checksum. Publish only successfully completed artifacts, do not overwrite earlier releases, and do not automatically prune without an approved retention policy. Do not track generated output in Git.
- Verify the actual exported artifact independently of the source checkout and installed workspace dependencies; inspect contents, start it with explicit non-secret runtime configuration, and check representative routes and assets. Keep intentional failure demos confined to their own routes. Do not bypass production access controls for smoke tests.
- Record the tested revision, versions, platform, exact commands and actual results. Native build results are not proof that a Docker builder works or that a different target is compatible. Report unexecuted checks as NOT RUN or BLOCKED.
- Deployment, CI/CD, production configuration changes and database runtime access require their own authorization.
