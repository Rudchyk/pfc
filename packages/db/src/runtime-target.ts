import { DatabaseOperationError, isAllowedLocalDatabaseName } from './target.ts';

export type ApplicationEnvironment =
  'development' | 'smoke' | 'staging' | 'staging-test' | 'production';

export function applicationEnvironment(env: NodeJS.ProcessEnv): ApplicationEnvironment {
  const value = env.APP_ENV ?? (env.NODE_ENV === 'development' ? 'development' : 'smoke');
  if (
    value === 'development' ||
    value === 'smoke' ||
    value === 'staging' ||
    value === 'staging-test' ||
    value === 'production'
  ) {
    return value;
  }
  throw new DatabaseOperationError('Invalid APP_ENV.');
}

export function resolveRuntimeDatabase(env: NodeJS.ProcessEnv, localDocker = false) {
  const mode = applicationEnvironment(env);
  if (localDocker && mode !== 'smoke' && mode !== 'staging' && mode !== 'staging-test') {
    throw new DatabaseOperationError(
      'Local Linux runner permits only smoke, staging or staging-test.',
    );
  }
  if (mode === 'smoke') {
    if (env.DATABASE_URL?.trim())
      throw new DatabaseOperationError('Smoke must not receive a database URL.');
    return undefined;
  }
  const expected = {
    staging: 'pfc_staging',
    'staging-test': 'pfc_staging_test',
    production: 'pfc_prod',
  };
  try {
    const url = new URL(env.DATABASE_URL ?? '');
    const name = url.pathname.slice(1);
    const development = mode === 'development';
    const allowedName = development
      ? isAllowedLocalDatabaseName(name) && (name === 'pfc' || name.startsWith('pfc_dev_'))
      : name === expected[mode];
    const hosts = localDocker
      ? ['host.docker.internal']
      : mode === 'staging' || mode === 'staging-test'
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
    if (url.hostname === 'localhost') url.hostname = '127.0.0.1';
    return { name, host: url.hostname, port, user, url: url.href };
  } catch {
    throw new DatabaseOperationError(
      'DATABASE_URL does not match the selected runtime environment and approved host.',
    );
  }
}
