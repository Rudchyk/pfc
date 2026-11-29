# Seed Data Lifecycle

- Keep schema migrations, versioned seed sets, real content imports and per-test fixtures independent.
- Reference seeds supply required stable lookup data; demo seeds supply optional synthetic examples. Never use real user data as demo seeds.
- Track versioned reference and synthetic demo seed definitions in Git. Never use seeds to store or synchronize real CMS-managed content; follow [Content Import Lifecycle](content-import.md).
- Keep seed definitions in the database package, grouped by purpose. Register named sets explicitly. Select a single set by name; never implicitly apply all.
- Use stable identities, a versioned definition and explicit ownership. Do not infer ownership from matching labels or keys alone.
- List registered sets without database access. Plan against the explicitly verified target without mutations; report proposed changes and conflicts.
- Require separate owner authorization for actual database access and exact target confirmation for writes. Use the database target safeguards.
- Require migrated schema, stop concurrent writers and lifecycle operations, and apply or remove atomically. Recheck the plan within the write transaction; verify the result before commit.
- Applying an identical owned set must be idempotent. Conflicting manual, modified or differently versioned records must fail closed. Do not silently overwrite, adopt, delete or upgrade them.
- Removal must only affect verified owned, unchanged, unreferenced rows. Preserve user data and refuse unsafe removal. A required default reference must not be removed when legacy records depend on it.
- Do not auto-seed on import, build, startup, migration or generic test startup. The integration database has no persistent seeds; individual integration cases may explicitly apply required sets in controlled setup and remove them in teardown. Use separately approved deployment procedures for remote environments.
- Missing required seed data must be visible and actionable; do not silently synthesize missing database records in the UI.
- Verify plan, apply, repeat, conflict and removal with authorized isolated data. Record evidence and distinguish unexecuted checks.
