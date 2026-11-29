# Content Import Lifecycle

## CMS-first and version control

- The CMS and its managed database/media storage are the source of truth for real editorial and business content. Git is the source of truth for code, schema, versioned seed definitions and synthetic examples, not a content repository.
- Never commit real content, CMS exports, import payloads, translations, media or user data. Keep actual import packages in the ignored content directory in the shared database package; use approved access, storage and backup procedures outside Git. Imports are explicit operational workflows, not deployments or ongoing CMS synchronization.
- Track only explicitly approved synthetic example packages needed to document or verify the import contract. Keep examples stable and free of real or private content. Do not replace tracked example files with actual payloads, force-add ignored content or broaden ignore exceptions for real content.
- Keep the content directory ignored by default with narrow exceptions for reviewed example files. Add exceptions only for approved synthetic examples; verify ignore rules before committing.
- Preserve CMS-managed content independently of application releases. A CMS-first policy does not require implementing a CMS in the foundation itself.

## Import workflow

- Keep real content packages independent of schema migrations, reference/demo seeds and temporary test fixtures. An example package may contain synthetic product content to demonstrate the workflow; do not use private data.
- Keep import packages in a dedicated content directory in the shared database package, alongside migrations and seeds. Use an explicit manifest with package identity, schema version and supported content type. Validate schema, stable identities, duplicate records and field values before accessing a database.
- Keep database import tooling in the shared database package. Never execute arbitrary code from content packages. Restrict file access to the approved content root; handle media, localization and publication only through separately approved workflows.
- Require an explicit package and verified database target for preview and apply. Validation must run without database access. Preview must be read-only and report proposed actions and unresolved references.
- Require separate owner authorization for actual database access and exact target confirmation before writes. Stop concurrent writers and lifecycle operations. Require current migrations and required reference data; never auto-create categories or seed data during import.
- Use stable content identities and explicit conflict policy. The default insert-only policy inserts missing records, leaves identical records unchanged and rejects conflicting records; never silently overwrite or delete existing or user-edited content.
- Recompute the plan in the write transaction and refuse blockers before writes. Apply atomically, verify resulting records and reconcile planned and actual counts before commit. Fail closed on errors and roll back partial writes.
- Do not automatically import on build, startup, migration, seed or test. Remote environments require separately approved procedures. Do not implicitly publish imported editorial content.
- Report validation and import outcomes without exposing secrets or unnecessary content. Verify first import, repetition, malformed input, missing references, conflicts and preservation of unrelated data using authorized isolated data; distinguish unexecuted checks.
