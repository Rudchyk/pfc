import { QueryTypes, type Sequelize } from 'sequelize';

import { createDatabase } from './connection.ts';
import {
  assertIdentity,
  DatabaseOperationError,
  maintenanceTarget,
  type DatabaseIdentity,
  type DatabaseTarget,
} from './target.ts';

export async function withVerifiedDatabase<T>(
  target: DatabaseTarget,
  operation: (database: Sequelize) => Promise<T>,
): Promise<T> {
  const database = createDatabase(target.url);

  try {
    const rows = await database.query<DatabaseIdentity>(
      'SELECT current_database() AS database, current_user AS username, session_user AS session_username, host(inet_server_addr()) AS address, inet_server_port() AS port',
      { type: QueryTypes.SELECT },
    );
    assertIdentity(target, rows[0]);
    return await operation(database);
  } finally {
    await database.close();
  }
}

export async function assertDatabaseAbsent(target: DatabaseTarget): Promise<void> {
  await withVerifiedDatabase(maintenanceTarget(target), async (database) => {
    const rows = await database.query<{ present: boolean }>(
      'SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = :name) AS present',
      { replacements: { name: target.name }, type: QueryTypes.SELECT },
    );
    if (rows[0]?.present !== false) {
      throw new DatabaseOperationError('Target database already exists or could not be verified.');
    }
  });
}

export async function createLocalDatabase(target: DatabaseTarget): Promise<void> {
  // Only call with a validated local target from the operation-specific resolver.
  await withVerifiedDatabase(maintenanceTarget(target), async (database) => {
    await database.query(`CREATE DATABASE "${target.name}" ENCODING 'UTF8' TEMPLATE template0`);
  });
  await withVerifiedDatabase(target, async () => {});
}
