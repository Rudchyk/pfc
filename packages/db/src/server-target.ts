import { closeSync, constants, fstatSync, openSync, readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { DatabaseOperationError, type DatabaseTarget } from './target.ts';

export const serverDatabases = {
  staging: { name: 'pfc_staging', migrate: 'pfc_staging_migrate', runtime: 'pfc_staging_runtime' },
  production: { name: 'pfc_prod', migrate: 'pfc_prod_migrate', runtime: 'pfc_prod_runtime' },
} as const;
export type ServerEnvironment = keyof typeof serverDatabases;

export function serverDatabase(environment: string) {
  if (!Object.hasOwn(serverDatabases, environment))
    throw new DatabaseOperationError('Explicit staging or production environment required.');
  return serverDatabases[environment as ServerEnvironment];
}

export function resolveServerTarget(
  environment: string,
  name: string,
  port: number,
  value: string,
): DatabaseTarget {
  const contract = serverDatabase(environment);
  try {
    const url = new URL(value);
    const user = decodeURIComponent(url.username);
    const password = decodeURIComponent(url.password);
    if (
      name !== contract.name ||
      !['postgres:', 'postgresql:'].includes(url.protocol) ||
      url.hostname !== '127.0.0.1' ||
      url.pathname !== '/' + name ||
      user !== contract.migrate ||
      !password ||
      password.includes('\0') ||
      url.search ||
      url.hash ||
      !Number.isInteger(port) ||
      port < 1 ||
      port > 65535 ||
      Number(url.port || '5432') !== port
    )
      throw new Error();
    return { name, host: '127.0.0.1', port, user, password, url: url.href };
  } catch {
    throw new DatabaseOperationError(
      'Migration credentials must match the explicit server database, loopback port and migration role.',
    );
  }
}

// Use exactly one private, authoritative configuration file. Never load runtime
// credentials or inherit DATABASE_URL/PG* routing from a developer shell.
export function readMigrationCredentials(path: string): string {
  if (!isAbsolute(path) || process.getuid?.() === undefined)
    throw new DatabaseOperationError('An absolute Linux migration credentials file is required.');
  try {
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const info = fstatSync(fd);
      if (
        !info.isFile() ||
        info.uid !== process.getuid() ||
        (info.mode & 0o777) !== 0o600 ||
        info.size > 16384
      )
        throw new Error();
      const text = readFileSync(fd, 'utf8');
      const match = /^DATABASE_URL=([^\s]+)\n?$/.exec(text);
      if (!match || match[0] !== text) throw new Error();
      return match[1];
    } finally {
      closeSync(fd);
    }
  } catch {
    throw new DatabaseOperationError(
      'Credentials file must be a private owner-only 0600 regular file containing one DATABASE_URL.',
    );
  }
}
