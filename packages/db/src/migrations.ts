import { QueryTypes, type Sequelize, type Transaction } from 'sequelize';

import { isPristineInitialDatabase } from './initial-migration.ts';
import { withDatabaseOperationLock } from './database-operation-lock.ts';
import { verifyMigrationBackup } from './migration-backup.ts';
import {
  assertLegacySchemaCheckpoint,
  executeMigrationStep,
  legacyMarkerPrefix,
} from './migration-execution.ts';
import { ledgerExists, validateMigrationLedger } from './migration-ledger.ts';
import { getVerifiedMigrations, type RegisteredMigration } from './migration-registry.ts';
import { DatabaseOperationError, type DatabaseTarget } from './target.ts';
import { runMigrationFlow } from './workflows.ts';

export async function migrationStatus(database: Sequelize, transaction?: Transaction) {
  const migrations = getVerifiedMigrations();
  // SequelizeStorage.executed() may initialize its table; status must stay read-only.
  const rows = await database.query<{ kind: string | null }>(
    `SELECT (
      SELECT c.relkind::text FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = 'sequelize_meta'
    ) AS kind`,
    { type: QueryTypes.SELECT, transaction },
  );
  const executed = ledgerExists(rows[0]?.kind)
    ? await database.query<{ name: unknown }>('SELECT name FROM public.sequelize_meta', {
        type: QueryTypes.SELECT,
        transaction,
      })
    : [];

  return validateMigrationLedger(
    migrations.map((migration) => migration.name),
    executed.map((migration) => migration.name),
  );
}

async function applyMigration(database: Sequelize, migration: RegisteredMigration): Promise<void> {
  const name = migration.name;
  const marker = legacyMarkerPrefix + name;
  const context = database.getQueryInterface();

  async function insertLedger(value: string, transaction: Transaction) {
    await database.query('INSERT INTO public.sequelize_meta (name) VALUES (:name)', {
      replacements: { name: value },
      transaction,
    });
  }

  await executeMigrationStep<Transaction>(name, migration.mode, {
    transaction: (run) => database.transaction(run),
    prepare: async (transaction) => {
      const status = await migrationStatus(database, transaction);
      if (status.pending[0] !== name) {
        throw new DatabaseOperationError('Migration preflight changed; execution refused.');
      }
      if (migration.mode === 'legacy') {
        const rows = await database.query<{
          todos: string | null;
          categories: string | null;
          category_code: boolean;
        }>(
          `SELECT
            (SELECT relkind::text FROM pg_catalog.pg_class
             WHERE oid = to_regclass('public.todos')) AS todos,
            (SELECT relkind::text FROM pg_catalog.pg_class
             WHERE oid = to_regclass('public.todo_categories')) AS categories,
            EXISTS (SELECT 1 FROM pg_catalog.pg_attribute
              WHERE attrelid = to_regclass('public.todos')
                AND attname = 'category_code' AND attnum > 0 AND NOT attisdropped)
              AS category_code`,
          { type: QueryTypes.SELECT, transaction },
        );
        assertLegacySchemaCheckpoint(name, rows[0]);
      }
      await database.query(
        'CREATE TABLE IF NOT EXISTS public.sequelize_meta (name varchar(255) PRIMARY KEY)',
        { transaction },
      );
    },
    mark: (transaction) => insertLedger(marker, transaction),
    apply: async (transaction) => {
      if (migration.mode === 'legacy') {
        await migration.up({ context });
      } else {
        if (!transaction) throw new DatabaseOperationError('Migration transaction is required.');
        await migration.up({ context, transaction });
      }
    },
    record: (transaction) => insertLedger(name, transaction),
    finish: async (transaction) => {
      const rows = await database.query<{ name: string }>(
        'UPDATE public.sequelize_meta SET name = :name WHERE name = :marker RETURNING name',
        { replacements: { name, marker }, type: QueryTypes.SELECT, transaction },
      );
      if (rows.length !== 1 || rows[0]?.name !== name) {
        throw new DatabaseOperationError('Legacy recovery marker verification failed.');
      }
    },
  });
}

export async function migrate(
  database: Sequelize,
  target: DatabaseTarget,
  backupDirectory?: string,
  verifyPlan?: () => Promise<void>,
): Promise<number> {
  return withDatabaseOperationLock(database, async () => {
    await verifyPlan?.();
    return runMigrationFlow(target.name, {
      status: () => migrationStatus(database),
      isPristineInitialDatabase: () => isPristineInitialDatabase(database),
      verifyBackup: (status) => verifyMigrationBackup(database, target, status, backupDirectory),
      apply: async () => {
        const status = await migrationStatus(database);
        const pending = new Set(status.pending);
        let applied = 0;
        for (const migration of getVerifiedMigrations()) {
          if (!pending.has(migration.name)) continue;
          await applyMigration(database, migration);
          applied++;
        }
        return applied;
      },
    });
  });
}
