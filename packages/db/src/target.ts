export class DatabaseOperationError extends Error {}

export type DatabaseTarget = {
  name: string;
  host: string;
  port: number;
  user: string;
  password: string;
  url: string;
};

export function isAllowedLocalDatabaseName(name: string): boolean {
  const match = /^(pfc|pfc_test|pfc_staging|pfc_staging_test|pfc_(dev|test)_[a-z0-9_]+)$/.exec(
    name,
  );
  return name.length <= 63 && match?.[0] === name;
}

export function resolveLocalTarget(
  name: string | undefined,
  env: NodeJS.ProcessEnv,
): DatabaseTarget {
  if (!name || !isAllowedLocalDatabaseName(name)) {
    throw new DatabaseOperationError('Explicit allowed --db is required.');
  }

  const test = isLocalTestDatabaseName(name);
  const staging = name === 'pfc_staging' || name === 'pfc_staging_test';
  const key = staging
    ? test
      ? 'STAGING_TEST_DATABASE_URL'
      : 'STAGING_DATABASE_URL'
    : test
      ? 'TEST_DATABASE_URL'
      : 'DATABASE_URL';
  const base = staging ? name : test ? 'pfc_test' : 'pfc';

  let url: URL;
  try {
    url = new URL(env[key] ?? '');
    if (
      !['postgres:', 'postgresql:'].includes(url.protocol) ||
      !['127.0.0.1', 'localhost'].includes(url.hostname) ||
      url.pathname !== '/' + base ||
      url.search ||
      url.hash ||
      !url.username ||
      !url.password
    ) {
      throw new Error();
    }

    const port = Number(url.port || '5432');
    const user = decodeURIComponent(url.username);
    const password = decodeURIComponent(url.password);
    if (
      !Number.isInteger(port) ||
      port < 1 ||
      port > 65535 ||
      user.includes('\0') ||
      password.includes('\0')
    ) {
      throw new Error();
    }

    url.hostname = '127.0.0.1';
    url.port = String(port);
    url.pathname = '/' + name;

    return { name, host: '127.0.0.1', port, user, password, url: url.href };
  } catch {
    throw new DatabaseOperationError(
      key +
        ' must identify the local ' +
        base +
        ' database with explicit credentials and no URL options.',
    );
  }
}

export type DatabaseIdentity = {
  database: string;
  username: string;
  session_username: string;
  address: string;
  port: number;
};

export function assertIdentity(
  target: DatabaseTarget,
  identity: DatabaseIdentity | undefined,
): void {
  if (
    !identity ||
    identity.database !== target.name ||
    identity.username !== target.user ||
    identity.session_username !== target.user ||
    identity.address !== target.host ||
    identity.port !== target.port
  ) {
    throw new DatabaseOperationError('Database identity mismatch; operation refused.');
  }
}

export function maintenanceTarget(target: DatabaseTarget): DatabaseTarget {
  const url = new URL(target.url);
  url.pathname = '/postgres';
  return { ...target, name: 'postgres', url: url.href };
}

export function branchDatabaseName(branch: string | undefined): string {
  const match = branch?.match(
    /^(feat|fix|hotfix|chore|docs|refactor|test|ci|audit|perf)\/([1-9][0-9]*)-[a-z0-9]+(?:-[a-z0-9]+)*$/,
  );
  if (!match || match[0] !== branch || match[2].length > 55) {
    throw new DatabaseOperationError('Explicit issue-linked --branch is required.');
  }
  return 'pfc_dev_' + match[2];
}

export function isLocalTestDatabaseName(name: string): boolean {
  return (
    isAllowedLocalDatabaseName(name) &&
    (name === 'pfc_test' || name.startsWith('pfc_test_') || name === 'pfc_staging_test')
  );
}

export function requiresMigrationBackup(name: string): boolean {
  return name === 'pfc' || name === 'pfc_staging';
}

export function assertStagingContentTarget(name: string): void {
  if (name === 'pfc_staging_test')
    throw new DatabaseOperationError(
      'Staging test database must remain schema-only outside test runs.',
    );
}

export function assertRestoreEnvironment(source: string, target: string): void {
  const staging = (name: string) => name === 'pfc_staging' || name === 'pfc_staging_test';
  if ((staging(source) || staging(target)) && source !== target) {
    throw new DatabaseOperationError(
      'Cross-environment staging restore is refused. Create and migrate test databases independently.',
    );
  }
}
