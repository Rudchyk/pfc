import { QueryTypes, type Sequelize } from 'sequelize';
import { SequelizeStorage, Umzug } from 'umzug';

import { backup, verifyBackup } from './backup.ts';
import { ledgerExists, validateMigrationLedger } from './migration-ledger.ts';
import { getVerifiedMigrations } from './migration-registry.ts';
import type { DatabaseTarget } from './target.ts';
import { runMigrationFlow } from './workflows.ts';

export async function migrationStatus(database: Sequelize) {
  const migrations = getVerifiedMigrations();
  // SequelizeStorage.executed() may initialize its table; status must stay read-only.
  const rows = await database.query<{ kind: string | null }>(
    `SELECT (
      SELECT c.relkind::text FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = 'sequelize_meta'
    ) AS kind`,
    { type: QueryTypes.SELECT },
  );
  const executed = ledgerExists(rows[0]?.kind)
    ? await database.query<{ name: unknown }>('SELECT name FROM public.sequelize_meta', {
        type: QueryTypes.SELECT,
      })
    : [];

  return validateMigrationLedger(
    migrations.map((migration) => migration.name),
    executed.map((migration) => migration.name),
  );
}

export async function migrate(
  database: Sequelize,
  target: DatabaseTarget,
  backupDirectory?: string,
): Promise<number> {
  return runMigrationFlow(target.name, {
    status: () => migrationStatus(database),
    backupAndVerify: async () => {
      const archive = await backup(target, backupDirectory);
      await verifyBackup(archive);
      console.log('Verified pre-migration backup: ' + archive);
    },
    apply: async () => {
      await migrationStatus(database);
      const runner = new Umzug({
        migrations: getVerifiedMigrations(),
        context: database.getQueryInterface(),
        storage: new SequelizeStorage({
          sequelize: database,
          schema: 'public',
          tableName: 'sequelize_meta',
        }),
        logger: undefined,
      });
      return (await runner.up()).length;
    },
  });
}
