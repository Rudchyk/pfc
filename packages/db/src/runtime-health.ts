import pg from 'pg';
import { assertRuntimeIdentity } from './runtime-connection.ts';
import { resolveRuntimeDatabase } from './runtime-target.ts';
import type { DatabaseIdentity } from './target.ts';

// A separate, short-lived connection prevents probes from exhausting the application pool.
const timeoutMs = 750;

export async function probeRuntimeDatabase(
  env: NodeJS.ProcessEnv,
  createClient = (config: pg.ClientConfig) => new pg.Client(config),
): Promise<boolean> {
  try {
    const target = resolveRuntimeDatabase(env);
    if (!target) return false;
    const client = createClient({
      connectionString: target.url,
      connectionTimeoutMillis: timeoutMs,
      query_timeout: timeoutMs,
      statement_timeout: timeoutMs,
    });
    // Network failures while idle or during cleanup must not crash the HTTP process.
    client.on('error', () => {});
    try {
      await client.connect();
      const result = await client.query<DatabaseIdentity>(
        'SELECT current_database() AS database, current_user AS username, session_user AS session_username, host(inet_server_addr()) AS address, inet_server_port() AS port',
      );
      assertRuntimeIdentity(target, result.rows[0]);
      return true;
    } finally {
      await client.end();
    }
  } catch {
    return false;
  }
}
