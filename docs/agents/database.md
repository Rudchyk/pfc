# Database Configuration and Operations

## Ownership

- Keep shared server-side database code, models, migrations and database tooling in the database workspace package.
- Use PostgreSQL, pg, Sequelize and Umzug for the database foundation.
- Do not load environment files in the database package. Receive explicit configuration from the caller.
- Keep database modules out of client-side imports and bundles; register models on the caller's Sequelize instance.
- Do not connect, synchronize application models, migrate or seed on import or application startup.
- Use migrations for schema changes. The migration ledger is initialized only during an explicitly approved migration, using the migration runner's controlled storage.

## Database Naming Convention

- The agent MUST use a project-specific lowercase database prefix and the following local naming convention:

  | Purpose                         | Name                      |
  | ------------------------------- | ------------------------- |
  | Persistent working database     | `<project>`               |
  | Persistent integration database | `<project>_test`          |
  | Temporary development database  | `<project>_dev_<suffix>`  |
  | Temporary integration database  | `<project>_test_<suffix>` |

- Database names MUST use lowercase ASCII letters, digits and underscores and MUST NOT exceed PostgreSQL's 63-byte identifier limit.
- For issue-linked branch databases, the suffix MUST be the issue number extracted from the approved Git branch naming convention, for example `feat/11-todo-crud` maps to `<project>_dev_11` and optionally `<project>_test_11`.
- For an epic, use the parent epic issue number for its paired temporary development and integration databases (`<project>_dev_<epic-id>` and `<project>_test_<epic-id>`). Provision them only when needed and separately authorized. Standalone tasks may use their own issue number. Sub-tasks may use the epic pair only with the owner's explicit target selection and a compatible schema; parallel or divergent sub-tasks requiring their own databases MUST use their own issue number and explicit authorization. Never implicitly select an epic database from a sub-task branch.
- The agent MUST NOT silently derive a target from an invalid branch, or fall back to a persistent database.

## Authorization and Targets

- Obtain separate owner authorization before accessing any actual database, including read-only queries.
- Require an explicit database target for operational commands. Validate the intended environment, host, port, database and user before connecting; verify the actual identity before executing operations.
- Fail closed on missing credentials, protected or unexpected targets. Never fall back from QA to the working database.
- Local tooling must not access remote databases. Use separately approved deployment procedures for staging and production.
- Keep persistent development and test databases distinct; allow explicitly named independent local databases.
- Manual provisioning through PostgreSQL tools is valid. Never automatically provision, reset or drop a database per branch.
- Use least privilege where practical; a local administrator is not a production credential.

## Lifecycle

- Use explicit migrations and a migration ledger. Status must not change the database.
- Never execute destructive operations without explicit owner authorization and exact target confirmation.
- Do not force-drop active connections or automatically recreate databases.
- Use trusted PostgreSQL native backup and restore tools, not ORM row export.
- Store local backups under the database package's ignored backups directory by default; allow an optional DATABASE_BACKUP_DIR override.
- Keep backups outside version control, build artifacts and release directories. Verify archive checksums before restore.
- Restore only into an explicitly selected empty database using a single transaction; never silently clean or overwrite an existing database.
- Stop concurrent writers and database lifecycle operations before a migration or restore.
- Separate server backup retention, offsite copies and disaster-recovery drills from local development tooling.

## Mandatory Pre-Migration Backup

- Obtain owner approval for read-only preflight, then separate approval for the native migration backup, then separate approval for applying the reviewed migration plan. A CLI confirmation is a target guard, not proof of owner approval.
- Stop all concurrent writers and lifecycle operations before backup and keep them stopped until migration verification completes. The shared advisory lock coordinates participating runners, not arbitrary writers or the interval between commands.
- For a persistent working database with pending migrations, create a native migration backup using the explicitly selected target and migration backup mode. Verify the archive SHA-256 and retain its migration evidence manifest. Do not create a backup implicitly during migration.
- Require explicit migration target confirmation and the named archive before any pending migration on the working database. Recheck the verified target, ledger, registry and archive evidence under the migration lock. Refuse stale, missing, mismatched or unverifiable evidence; no skip-backup option.
- Migration backup evidence expires 30 minutes from the start of backup. A server restart, changed database identity, ledger or migration source digests invalidates it. A checksum and manifest are not a signature or proof that application data remained unchanged; the operator MUST ensure quiescence and trusted local storage. Ordinary backups and clone archives do not authorize migration.
- A no-op migration MUST NOT create a backup. Verify the migration status after applying changes. Isolated development and test databases require explicit migration confirmation, but no mandatory backup. Staging and production MUST enforce equivalent protection in separately approved deployment workflows.

## Integration Test Cleanup

- Integration tests MUST use an explicitly verified test database, never a working database or its real-user data.
- Each test MUST clean up its own test data after execution, on success or failure, including partial setup failures. Use transaction rollback where applicable or explicit scoped cleanup in teardown/finally.
- Every integration database (persistent or temporary) MUST be schema-only between runs: all known migrations applied, no manually preloaded reference/demo seeds, imported content or test fixtures. Cleanup MUST preserve schema, migration ledger and unrelated data. Do not truncate or drop persistent databases as a routine cleanup mechanism.
- Verify the empty application-data baseline and unchanged migration ledger before/after cases. Fail closed on unexpected rows; never delete them to make a test pass. Stop concurrent writers and lifecycle operations before integration execution; an advisory lock prevents overlapping cooperating runners only.
- Cleanup failure MUST fail the test run and be reported; the agent MUST NOT proceed with a contaminated test database until the issue is resolved.

## Temporary Database Lifecycle

- A temporary database MUST be created only when needed and with explicit owner authorization. A branch switch MUST NOT create, reset or delete a database automatically.
- An explicitly invoked clone command MUST validate the issue-linked branch name, verify the working source and absent target, create and verify a native source backup, create the new development database and restore the archive into it.
- The clone MUST NOT overwrite an existing database, migrate the source, or silently delete a partially created database on failure. Retain the backup and report incomplete operations for owner review.
- Branch-specific runtime commands MUST use the explicitly selected temporary development database through process-local environment configuration, without rewriting committed or local environment files. Missing targets MUST fail closed.
- The agent MUST NOT clone working data into integration test databases. Only authorized local data may be cloned; staging and production user data MUST NOT be copied by local branch tooling.
- A temporary epic integration database MUST be created empty and migrated explicitly from the corresponding epic revision; never clone development or production data into it. Keep the persistent integration database aligned with the stable integration branch, not unmerged epic migrations. Reuse the QA connection profile with an explicit test target; do not create new environment files or scripts per epic.
- Retain the epic pair while the epic needs it. Sub-task completion alone MUST NOT trigger deletion of the parent epic databases. After the final epic merge, verify the persistent databases against the merged migration set under separate authorization and obtain explicit approval to dispose of each temporary target.
- When branch work is complete, the agent MUST identify temporary databases, stop their consumers, determine whether data needs to be retained, request explicit owner approval for cleanup, and drop only the confirmed temporary targets. Verify the result and report any retained database. Persistent working and integration databases MUST NOT be dropped as branch cleanup.

## Security and Verification

- Never print database URLs, passwords, raw environment variables or sensitive SQL/error details.
- Do not pass passwords in subprocess command-line arguments.
- Verify target guards with synthetic inputs before authorized database smoke tests.
- Record PASS, FAIL and NOT RUN accurately. A successful static check is not evidence of an actual connection, migration or restore.
