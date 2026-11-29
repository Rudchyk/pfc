# Content Import Lifecycle

- Keep real content packages independent of schema migrations, reference/demo seeds and temporary test fixtures. An example package may contain synthetic product content to demonstrate the workflow; do not use private data.
- Keep reviewable data files under the content directory. Use an explicit manifest with package identity, schema version and supported content type. Validate schema, stable identities, duplicate records and field values before accessing a database.
- Keep database import tooling in the shared database package. Never execute arbitrary code from content packages. Restrict file access to the approved content root; handle media, localization and publication only through separately approved workflows.
- Require an explicit package and verified database target for preview and apply. Validation must run without database access. Preview must be read-only and report proposed actions and unresolved references.
- Require separate owner authorization for actual database access and exact target confirmation before writes. Stop concurrent writers and lifecycle operations. Require current migrations and required reference data; never auto-create categories or seed data during import.
- Use stable content identities and explicit conflict policy. The default insert-only policy inserts missing records, leaves identical records unchanged and rejects conflicting records; never silently overwrite or delete existing or user-edited content.
- Recompute the plan in the write transaction and refuse blockers before writes. Apply atomically, verify resulting records and reconcile planned and actual counts before commit. Fail closed on errors and roll back partial writes.
- Do not automatically import on build, startup, migration, seed or test. Remote environments require separately approved procedures. Do not implicitly publish imported editorial content.
- Report validation and import outcomes without exposing secrets or unnecessary content. Verify first import, repetition, malformed input, missing references, conflicts and preservation of unrelated data using authorized isolated data; distinguish unexecuted checks.
