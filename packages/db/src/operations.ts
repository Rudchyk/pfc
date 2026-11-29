import { QueryTypes, type Sequelize } from 'sequelize';

import { createDatabase } from './connection.ts';
import { assertIdentity, type DatabaseIdentity, type DatabaseTarget } from './target.ts';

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
