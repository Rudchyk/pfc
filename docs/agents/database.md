# Database Configuration and Operations

## Ownership

- Keep shared server-side database code, models, migrations and database tooling in the database workspace package.
- Use PostgreSQL, pg, Sequelize and Umzug for the database foundation.
- Do not load environment files in the database package. Receive explicit configuration from the caller.
- Keep database modules out of client-side imports and bundles; register models on the caller's Sequelize instance.
- Do not connect, synchronize application models, migrate or seed on import or application startup.
- Use migrations for schema changes. The migration ledger is initialized only during an explicitly approved migration, using the migration runner's controlled storage.

## Database Naming Convention

- The agent MUST use the actual project's approved stable lowercase database prefix, represented below by `<project>`. Substitute the actual prefix in executable commands; never copy a reference implementation's database names into another project. Use the following local naming convention:

  | Purpose                                | Name                      |
  | -------------------------------------- | ------------------------- |
  | Persistent working database            | `<project>`               |
  | Persistent integration database        | `<project>_test`          |
  | Temporary development database         | `<project>_dev_<suffix>`  |
  | Temporary integration database         | `<project>_test_<suffix>` |
  | Persistent local staging database      | `<project>_staging`       |
  | Persistent local staging test database | `<project>_staging_test`  |
  | Protected server production database   | `<project>_prod`          |

- Database names MUST use lowercase ASCII letters, digits and underscores and MUST NOT exceed PostgreSQL's 63-byte identifier limit.
- For issue-linked branch databases, the suffix MUST be the issue number extracted from the approved Git branch naming convention, for example `feat/11-todo-crud` maps to `<project>_dev_11` and optionally `<project>_test_11`.
- For an epic, use the parent epic issue number for its paired temporary development and integration databases (`<project>_dev_<epic-id>` and `<project>_test_<epic-id>`). Provision them only when needed and separately authorized. Standalone tasks may use their own issue number. Sub-tasks may use the epic pair only with the owner's explicit target selection and a compatible schema; parallel or divergent sub-tasks requiring their own databases MUST use their own issue number and explicit authorization. Never implicitly select an epic database from a sub-task branch.
- The agent MUST NOT silently derive a target from an invalid branch, or fall back to a persistent database.

## Authorization and Targets

- Obtain separate owner authorization before accessing any actual database, including read-only queries.
- Require an explicit database target for operational commands. Validate the intended environment, host, port, database and user before connecting; verify the actual identity before executing operations.
- Fail closed on missing credentials, protected or unexpected targets. Never fall back from QA to the working database.
- Local tooling must not access remote databases or production targets. DB CLI loads exactly one root environment file by default according to the explicit target: `.env.local` for working, temporary development and local staging databases; `.env.qa.local` for persistent integration, temporary integration and local staging-test databases. Each selected file must provide one `DATABASE_URL` identifying the exact target or its approved family base (`<project>` for development/staging, `<project>_test` for integration/staging-test). The explicit target determines the connection database; never cross families or fall back to another file. All commands, including CREATE, follow the same selection. An optional `--env=<path>` overrides only the selected file, never the target guard; the selected role must have the privileges required for the operation. CREATE connects to the local maintenance database, creates only the authorized target, and verifies its identity. No remote or production target is permitted. Use separately approved deployment procedures for server staging and production. For isolated local staging/test only, an explicit file with the exact target URL may serve both the database CLI and local release runtime; use a loopback URL and adapt only the host in the container runner. Keep server administration and application credentials separate, enforce least privilege and verify runtime identity before application work.
- Keep persistent development and test databases distinct; allow explicitly named independent local databases.
- Manual provisioning through PostgreSQL tools is valid. Never automatically provision, reset or drop a database per branch.
- Use least privilege where practical; a local administrator is not a production credential.

## Lifecycle

- Use explicit migrations and a migration ledger. Status must not change the database.
- Never execute destructive operations without explicit owner authorization and exact target confirmation.
- Do not force-drop active connections or automatically recreate databases.
- Use trusted PostgreSQL native backup and restore tools, not ORM row export.
- Store local backups under the database package's ignored backups directory by default; allow an optional DATABASE_BACKUP_DIR override.
- Keep backups outside version control, build artifacts and release directories. Verify archive checksums before restore. The restore CLI MUST accept an explicit canonical archive basename only, not an absolute or relative path; resolve its validated source database directory within configured backup storage. Reject redirected target directories and nonregular or symlink archive/checksum files. The source and explicitly selected empty restore target may differ.
- Restore only into an explicitly selected empty database using a single transaction; never silently clean or overwrite an existing database.
- Stop concurrent writers and database lifecycle operations before a migration or restore.
- Separate server backup retention, offsite copies and disaster-recovery drills from local development tooling.

## Migration Registry and Ledger

- Migration sources MUST be regular files in `packages/db/migrations/`, named `NNNN-short-kebab-case.ts`. The numeric sequence starts at 0001, is contiguous and strictly increasing; both full names and numeric identifiers MUST be unique.
- Append each new migration to the explicit registry in `packages/db/src/migration-registry.ts` in sequence, with its execution mode and lowercase SHA-256 of UTF-8 source after replacing CRLF with LF only. The registry MUST cover every migration file exactly once. Run the existing DB-free checks before requesting real execution.
- Released or already applied migrations and their pinned digests MUST remain immutable. Never renumber, rename, reformat, delete, or replace them; never change an existing digest merely to make validation pass. Correct mistakes with a new reviewed migration. A registry checksum is a source-integrity guard, not historical proof or authentication against coordinated edits of source and digest.
- The runner MUST verify the registry before reading the ledger or applying migrations. `public.sequelize_meta` may be absent on an empty baseline or be an ordinary table; standalone status MUST NOT create it. Valid ledger names form an exact contiguous prefix of the registry regardless of returned row order or database collation.
- Unknown, duplicate, malformed, gapped or recovery-marker entries and unexpected ledger relation kinds MUST fail closed. A successful status lists executed and pending migrations in registry order with no unknown entries. Never repair a ledger by inserting, deleting or renaming rows to make status pass.
- Ledger membership does not prove historical execution order, historical source digests or complete schema equivalence. Verify the actual schema and relevant data independently, particularly when a ledger is absent on a nonempty database or the state is unexpected.

## Migration Execution and Recovery

- New migrations MUST use transactional mode and the caller-provided Sequelize transaction for every database change. Keep schema changes additive where feasible; plan compatibility and any data transformations explicitly. Seeds and CMS content remain separate lifecycle operations.
- Each transactional migration's DDL/DML and ledger entry MUST commit atomically in one managed transaction. This is a per-migration guarantee, not an all-or-nothing guarantee for the entire pending batch. Recognize that not all PostgreSQL operations can execute in a transaction; unsupported nontransactional DDL requires a separately approved design and is not supported by the current runner.
- Where a project has historical self-managed migrations, retain their explicitly registered legacy execution mode. Do not wrap or rewrite historical sources to simulate atomicity. Check the recognizable historical schema checkpoint before execution; commit a reserved project-specific recovery marker (for example, `__<project>_migration_in_progress__:<name>`) in the ledger before legacy DDL, then replace it with the applied name only after successful execution. Use the project's actual reserved marker format, not a literal placeholder.
- An incomplete legacy migration MUST retain its recovery blocker; both status and migration MUST refuse further progress. A marker may coexist with committed DDL and is not proof that DDL completed. Historical checkpoints detect recognizable partial states, not full schema equivalence.
- On unexpected failure, interruption, lost connection, ambiguous commit or recovery marker, stop. Preserve the database, ledger, relevant logs and any backup. With separate owner approval, inspect verified target identity, raw ledger and actual schema/data read-only before proposing recovery. Do not automatically retry, remove markers, edit ledger rows, reset, restore, drop, or run destructive down migrations. Any repair, forward correction, restore or disposal is a separate reviewed and authorized operation.
- Application startup, import, build and default tests MUST NOT run migrations. Applying any migration requires a previously approved plan, explicit target and matching confirmation, even for isolated targets or a no-op.

## Database Operation Lock

- Migration, migration-backup creation, ordinary CLI backup and integration execution cooperate using the nonblocking PostgreSQL transaction-scoped advisory lock using a stable, documented project-specific key shared by all cooperating runners, scoped per database. Refuse work if acquisition fails or is not unequivocally successful.
- Keep the lock alive on a dedicated pooled connection across preflight, operation and post-verification; allow separate connections for actual migration transactions. Do not wrap a CLI invocation in an outer lock on the same target: the command owns its lock.
- The managed lock transaction releases it on completion or failure; loss of the connection also releases it and does not undo already committed steps. Stop and inspect after an interruption.
- Standalone status remains read-only and does not acquire this lock. This guard coordinates cooperating runners only: it does not exclude external writers, application traffic, seed/import, arbitrary DDL or all other lifecycle operations. Stop these separately and maintain quiescence across commands.

## Mandatory Pre-Migration Backup

- Obtain owner approval for read-only preflight, then separate approval for the native migration backup when required, then separate approval for applying the reviewed migration plan. A CLI confirmation is a target guard, not proof of owner approval.
- Stop all concurrent writers and lifecycle operations before backup and keep them stopped until migration verification completes. The shared advisory lock coordinates participating runners, not arbitrary writers or the interval between commands.
- For a persistent working or local staging database with pending migrations, except a positively verified pristine initial database, create a native migration backup using the explicitly selected target and migration backup mode. Verify the archive SHA-256 and retain its migration evidence manifest. Do not create a backup implicitly during migration.
- Sole initial-migration exception: a persistent target with no executed migrations may skip backup only when a read-only catalog check also proves the ledger is absent and the database has no application or user-created objects (including other schemas, functions, relations, extensions beyond the default, large objects and replication/foreign objects). Repeat the plan and pristine-state checks under the existing database operation lock before any write. A nonempty or inconclusive check requires the verified backup gate; a changed plan or loss of pristine state after granting the exception blocks execution. No manual skip-backup flag. Stop all external writers even for initial migration. Subsequent migrations always require the existing backup gate.
- Require explicit migration target confirmation before any pending migration on the persistent working or local staging database. Automatically select the newest canonical backup candidate by UTC filename timestamp in the exact target backup directory, including incomplete triplets; refuse missing, tied or invalid newest candidates without falling back to older backups. Do not accept an archive path or name for migration. Report the verified archive basename. Recheck the verified target, ledger, registry and archive evidence under the migration lock. Refuse stale, missing, mismatched or unverifiable evidence; no skip-backup option.
- Verify the selected regular, non-symlink archive and both adjacent sidecars (`.sha256` and `.migration.json`) in the canonical exact-target backup directory. The evidence binds the archive basename, checksum, version, start timestamp, verified database identity (including database OID and PostgreSQL server start), exact applied/pending plan and registry digests. Recheck the plan after archive verification and before applying.
- Migration backup evidence expires 30 minutes from the start of backup (exactly 30 minutes is accepted; future timestamps or greater age are refused). A server restart, changed database identity, ledger or migration source digests invalidates it. A checksum and manifest are not a signature or proof that application data remained unchanged; the operator MUST ensure quiescence and trusted local storage. Ordinary backups and clone archives do not authorize migration.
- A confirmed no-op migration MUST NOT create or require a backup; migration-backup mode refuses an empty pending plan. The mandatory verified-backup gate in the local CLI applies to the persistent working and local staging databases (`<project>`, `<project>_staging`), not the persistent QA databases (`<project>_test`, `<project>_staging_test`) or explicitly isolated development/test targets. All migrations still require matching confirmation and owner approval. Verify migration status after applying changes. Server staging and production MUST enforce equivalent protection (including the verified-pristine initial exception if implemented) in separately approved deployment workflows; production remains outside the local CLI.
- An expired archive may be retained as historical or recovery evidence but does not authorize a new migration. Archive catalog inspection using `pg_restore --list` and a matching checksum do not establish successful restoration; a restore drill requires separate approval.

## Integration Test Cleanup

- Integration tests MUST use an explicitly verified test database, never a working database or its real-user data.
- Each test MUST clean up its own test data after execution, on success or failure, including partial setup failures. Use transaction rollback where applicable or explicit scoped cleanup in teardown/finally.
- Staging-test is provisioned empty and migrated independently, not cloned from staging. Refuse cross-environment staging restores, and external seed/content mutations of the staging-test baseline. Integration fixtures are scoped to the authorized test run.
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

## Migration Rehearsal and Evidence

- Before real execution, run DB-free registry, ledger, execution, lock, target and backup-gate regression tests. Rehearse a fresh schema and an upgrade from the pinned previous stable migration set with deterministic synthetic rows on explicitly approved isolated databases. Never use the persistent working or QA databases to rehearse an unmerged schema.
- Verify registry integrity, exact ledger, actual column types/nullability/defaults, required relations, keys and indexes, fixture counts and original data (including a reproducible snapshot digest where appropriate). Confirm additive migration semantics and run separately approved integration regression on a clean current test baseline.
- Rehearse transactional failure/rollback, legacy recovery blocking where legacy migrations exist, lock contention/release and independent database targets, and backup verification with positive and negative cases. Fault injection MUST use specifically authorized isolated targets; preserve failed states for inspection until the owner separately authorizes recovery or disposal. Never weaken real guards to pass a test.
- Use canonical target resolution and identity verification for all diagnostic scripts. Use a separate process per profile with one selected env file, clearing inherited database credentials and backup storage overrides before loading. Never load working and QA profiles together. A DB-free resolver preflight verifies configuration only, not a connection.
- For independent multi-query read-only postflight, use a verified database and a READ ONLY REPEATABLE READ transaction; verify the transaction settings before inspecting application state. Compare ledger names in registry order or using deterministic C collation without discarding duplicates. Use portable catalog queries (for example, `pg_catalog.pg_database.datcollate` instead of the removed `lc_collate` setting). Use named assertions and sanitized failure stages/SQLSTATE without exposing raw driver messages or credentials.
- Record exact revision, targets, authorization boundaries, commands and actual outcomes. Distinguish DB-free workflow simulation, real component verification on isolated targets and end-to-end working-target execution. An isolated native backup/evidence rehearsal plus DB-free mandatory-gate tests does not establish actual working-database application or restore success.
- Stop at the first unexpected result, report what was and was not verified, and keep artifacts and isolated databases until separately approved cleanup. Never treat approval for verification as permission to repair or dispose.

## Security and Verification

- Never print database URLs, passwords, raw environment variables or sensitive SQL/error details.
- Do not pass passwords in subprocess command-line arguments.
- Verify target guards with synthetic inputs before authorized database smoke tests.
- Record PASS, FAIL and NOT RUN accurately. A successful static check is not evidence of an actual connection, migration or restore.
