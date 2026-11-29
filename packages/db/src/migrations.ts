import { QueryTypes, type Sequelize } from 'sequelize';
import { SequelizeStorage, Umzug } from 'umzug';

import { baseline } from '../migrations/0001-baseline.ts';
import { DatabaseOperationError } from './target.ts';

const migrations = [baseline];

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

export async function migrate(database: Sequelize) {
  const status = await migrationStatus(database);
  if (status.unknown.length) {
    throw new DatabaseOperationError('Unknown migration ledger entries; migration refused.');
  }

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

  return runner.up();
}
