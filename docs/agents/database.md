# Database Configuration and Operations

## Ownership

- Keep shared server-side database code, models, migrations and database tooling in the database workspace package.
- Use PostgreSQL, pg, Sequelize and Umzug for the database foundation.
- Do not load environment files in the database package. Receive explicit configuration from the caller.
- Keep database modules out of client-side imports and bundles; register models on the caller's Sequelize instance.
- Do not connect, synchronize application models, migrate or seed on import or application startup.
- Use migrations for schema changes. The migration ledger may be initialized by Umzug storage.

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

## Security and Verification

- Never print database URLs, passwords, raw environment variables or sensitive SQL/error details.
- Do not pass passwords in subprocess command-line arguments.
- Verify target guards with synthetic inputs before authorized database smoke tests.
- Record PASS, FAIL and NOT RUN accurately. A successful static check is not evidence of an actual connection, migration or restore.
