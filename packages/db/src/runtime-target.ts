import { DatabaseOperationError, isAllowedLocalDatabaseName } from './target.ts';

// Internal runner switch, not an environment identity or a deployment setting.
export function isSmokeMode(env: NodeJS.ProcessEnv): boolean {
  if (env.SMOKE_MODE === undefined) return false;
  if (env.SMOKE_MODE !== '1' || env.DATABASE_URL?.trim())
    throw new DatabaseOperationError('Invalid DB-free smoke configuration.');
  return true;
}

export function resolveRuntimeDatabase(env: NodeJS.ProcessEnv, localDocker = false) {
  if (isSmokeMode(env)) return undefined;
  try {
    const url = new URL(env.DATABASE_URL ?? '');
    const name = url.pathname.slice(1);
    const staging = name === 'pfc_staging' || name === 'pfc_staging_test';
    const development =
      isAllowedLocalDatabaseName(name) && (name === 'pfc' || name.startsWith('pfc_dev_'));
    const allowedName = localDocker
      ? staging
      : env.NODE_ENV === 'development'
        ? development
        : staging || name === 'pfc_prod' || development;
    const hosts = localDocker
      ? ['127.0.0.1', 'localhost', 'host.docker.internal']
      : staging
        ? ['127.0.0.1', 'localhost', 'host.docker.internal']
        : ['127.0.0.1', 'localhost'];
    const port = Number(url.port || '5432');
    const user = decodeURIComponent(url.username);
    const password = decodeURIComponent(url.password);
    if (
      !allowedName ||
      !['postgres:', 'postgresql:'].includes(url.protocol) ||
      !hosts.includes(url.hostname) ||
      url.search ||
      url.hash ||
      !user ||
      !password ||
      user.includes('\0') ||
      password.includes('\0') ||
      !Number.isInteger(port) ||
      port < 1 ||
      port > 65535
    )
      throw new Error();
    if (localDocker) url.hostname = 'host.docker.internal';
    else if (url.hostname === 'localhost') url.hostname = '127.0.0.1';
    return { name, host: url.hostname, port, user, url: url.href };
  } catch {
    throw new DatabaseOperationError(
      'DATABASE_URL must identify an approved runtime database and host.',
    );
  }
}
