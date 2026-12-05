import { QueryTypes } from 'sequelize';
import { createDatabase } from './connection.ts';
import { resolveRuntimeDatabase } from './runtime-target.ts';
import { DatabaseOperationError, type DatabaseIdentity } from './target.ts';

export async function createVerifiedRuntimeDatabase(env: NodeJS.ProcessEnv) {
  const target = resolveRuntimeDatabase(env);
  if (!target) throw new DatabaseOperationError('Database access is disabled in smoke mode.');
  const database = createDatabase(target.url);
  try {
    const [identity] = await database.query<DatabaseIdentity>(
      'SELECT current_database() AS database, current_user AS username, session_user AS session_username, host(inet_server_addr()) AS address, inet_server_port() AS port',
      { type: QueryTypes.SELECT },
    );
    assertRuntimeIdentity(target, identity);
    return database;
  } catch {
    await database.close();
    throw new DatabaseOperationError('Runtime database identity verification failed.');
  }
}

export function assertRuntimeIdentity(
  target: NonNullable<ReturnType<typeof resolveRuntimeDatabase>>,
  identity: DatabaseIdentity | undefined,
) {
  if (
    !identity ||
    identity.database !== target.name ||
    identity.username !== target.user ||
    identity.session_username !== target.user ||
    identity.port !== target.port ||
    !identity.address ||
    (target.host === '127.0.0.1' && identity.address !== '127.0.0.1')
  ) {
    throw new DatabaseOperationError('Runtime database identity mismatch.');
  }
}
