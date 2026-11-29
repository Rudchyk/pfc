import { QueryTypes, type Sequelize } from 'sequelize';
import { SequelizeStorage, Umzug } from 'umzug';

import { baseline } from '../migrations/0001-baseline.ts';
import { createTodos } from '../migrations/0002-create-todos.ts';
import { createTodoCategories } from '../migrations/0003-create-todo-categories.ts';
import { backup, verifyBackup } from './backup.ts';
import type { DatabaseTarget } from './target.ts';
import { runMigrationFlow } from './workflows.ts';

const migrations = [baseline, createTodos, createTodoCategories];

export async function migrationStatus(database: Sequelize) {
  // SequelizeStorage.executed() may initialize its table; status must stay read-only.
  const rows = await database.query<{ ledger: string | null }>(
    "SELECT to_regclass('public.sequelize_meta') AS ledger",
    { type: QueryTypes.SELECT },
  );
  const executed = rows[0]?.ledger
    ? await database.query<{ name: string }>(
        'SELECT name FROM public.sequelize_meta ORDER BY name',
        {
          type: QueryTypes.SELECT,
        },
      )
    : [];

  const names = migrations.map((migration) => migration.name);
  const applied = executed.map((migration) => migration.name);
  return {
    executed: applied,
    pending: names.filter((name) => !applied.includes(name)),
    unknown: applied.filter((name) => !names.includes(name)),
  };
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
      const runner = new Umzug({
        migrations,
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
