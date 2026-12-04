# Linux Build Implementation Plan

This optional blueprint is for projects that need a Linux-compatible artifact while developing on another OS. Follow the project's approved runtime and [Build and Runtime](../agents/build.md) rules. Do not require Docker on production hosts merely because Docker is used to build.

1. Inspect the existing scripts, version pins, target platform and application output contract. Compose the root quality gate from existing checks, include unchanged owned files and verify both success and deliberate failures.
2. Use a target-compatible Linux builder with pinned runtime/package manager and frozen installation. Expose a simple canonical release command requiring a clean committed source revision. Provide only the approved source revision and non-secret inputs; exclude local data, secrets and generated files.
3. Run the full quality gate before the scoped build in the isolated builder. After dependency installation, deny build-time network access where supported. Do not run migrations or access external services.
4. Export the complete standalone output with server, traced runtime dependencies, static/public assets and filesystem metadata preserved. Archive on Linux, record its checksum and revision, and store it in a new Git-ignored release directory without replacing previous artifacts. Extract in a new directory on compatible Linux. No package installation should be required at runtime.
5. Provide a canonical local runtime command for an explicitly selected, verified release when approved. Start the archive without rebuilding, from a directory outside the workspace, with loopback binding, an explicit port and an approved runtime profile. Keep release storage read-only and default to synthetic smoke configuration. Test expected routes, assets, runtime variable injection, intentional failure boundaries and production access restrictions. Final E2E and performance/accessibility checks, when adopted, run against the exported artifact in production mode. Real DB scenarios require separate authorization.
6. Record actual evidence, including target identity and any NOT RUN or BLOCKED scenarios. Verify Docker export and target startup independently of native development builds. Obtain separate merge/closure approvals.

Concrete reference commands and settings belong in the implementation README, not the reusable agent rules.
