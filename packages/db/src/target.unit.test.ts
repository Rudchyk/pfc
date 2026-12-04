import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  assertIdentity,
  assertRestoreEnvironment,
  assertStagingContentTarget,
  requiresMigrationBackup,
  branchDatabaseName,
  maintenanceTarget,
  resolveLocalTarget,
  resolveLocalCreationTarget,
} from './target.ts';

const env = {
  DATABASE_URL: 'postgresql://postgres:dummy@127.0.0.1:5432/pfc',
};

test('explicit local targets select the corresponding profile', () => {
  assert.equal(resolveLocalTarget('pfc', env).name, 'pfc');
  assert.equal(resolveLocalTarget('pfc_dev_sample', env).name, 'pfc_dev_sample');
  const target = resolveLocalTarget('pfc_test_sample', {
    DATABASE_URL: 'postgresql://tester:dummy@localhost:5433/pfc_test',
  });
  assert.equal(target.user, 'tester');
  assert.equal(target.port, 5433);
  assert.equal(target.host, '127.0.0.1');
  assert.equal(new URL(target.url).pathname, '/pfc_test_sample');
  assert.equal(maintenanceTarget(target).name, 'postgres');
});

test('missing, protected and malformed targets are rejected without a connection', () => {
  for (const name of [
    undefined,
    '',
    'postgres',
    'template1',
    'other',
    'pfc;drop',
    'pfc_dev_',
    'pfc_test_' + 'a'.repeat(64),
  ]) {
    assert.throws(() => resolveLocalTarget(name, env));
  }
  assert.throws(() => resolveLocalTarget('pfc_test', { DATABASE_URL: env.DATABASE_URL }));
  for (const url of [
    'postgresql://postgres:dummy@example.org:5432/pfc',
    'postgresql://postgres:dummy@127.0.0.1:5432/other',
    'postgresql://postgres:dummy@127.0.0.1:5432/pfc?host=remote',
    'postgresql://postgres@127.0.0.1:5432/pfc',
    'not-a-url',
  ]) {
    assert.throws(() => resolveLocalTarget('pfc', { DATABASE_URL: url }));
  }
});

test('actual database identity must match the explicit target', () => {
  const target = resolveLocalTarget('pfc', env);
  const identity = {
    database: 'pfc',
    username: 'postgres',
    session_username: 'postgres',
    address: '127.0.0.1',
    port: 5432,
  };
  assert.doesNotThrow(() => assertIdentity(target, identity));
  for (const mismatch of [
    { database: 'pfc_test' },
    { username: 'other' },
    { session_username: 'other' },
    { address: '192.0.2.1' },
    { port: 5433 },
  ]) {
    assert.throws(() => assertIdentity(target, { ...identity, ...mismatch }));
  }
  assert.throws(() => assertIdentity(target, undefined));
});

test('branch database names follow the issue-linked Git convention', () => {
  assert.equal(branchDatabaseName('feat/11-todo-crud'), 'pfc_dev_11');
  assert.equal(branchDatabaseName('fix/42-bug'), 'pfc_dev_42');
  for (const branch of [
    undefined,
    '',
    'main',
    'feat/no-issue',
    'feat/0-demo',
    'feat/01-demo',
    'feature/11-demo',
    'feat/11-Demo',
    'feat/11-demo/extra',
    'feat/11-demo\n',
    'feat/' + '1'.repeat(56) + '-demo',
  ]) {
    assert.throws(() => branchDatabaseName(branch));
  }
  const target = resolveLocalTarget(branchDatabaseName('feat/11-todo-crud'), env);
  assert.equal(target.user, 'postgres');
  assert.equal(new URL(target.url).pathname, '/pfc_dev_11');
});

test('staging uses separate exact local credentials and never falls back to development', () => {
  const staging = { DATABASE_URL: 'postgresql://stage:dummy@localhost/pfc_staging' };
  const qa = { DATABASE_URL: 'postgresql://qa:dummy@127.0.0.1/pfc_staging_test' };
  assert.equal(resolveLocalTarget('pfc_staging', staging).user, 'stage');
  assert.equal(resolveLocalTarget('pfc_staging_test', qa).user, 'qa');
  for (const name of ['pfc_staging', 'pfc_staging_test', 'pfc_prod'])
    assert.throws(() => resolveLocalTarget(name, env));
  assert.throws(() =>
    resolveLocalTarget('pfc_prod', { DATABASE_URL: 'postgresql://stage:dummy@localhost/pfc_prod' }),
  );
  assert.throws(() => resolveLocalTarget('pfc_staging', qa));
  assert.throws(() => resolveLocalTarget('pfc_staging_test', staging));
  assert.throws(() => resolveLocalTarget('pfc_test', staging));
  assert.throws(() =>
    resolveLocalTarget('pfc_staging', { STAGING_DATABASE_URL: staging.DATABASE_URL }),
  );
  assert.equal(
    resolveLocalTarget('pfc_dev_17', {
      DATABASE_URL: 'postgresql://dev:dummy@localhost/pfc_dev_17',
    }).name,
    'pfc_dev_17',
  );
  assert.throws(() =>
    resolveLocalTarget('pfc_dev_18', {
      DATABASE_URL: 'postgresql://dev:dummy@localhost/pfc_dev_17',
    }),
  );
  assert.equal(requiresMigrationBackup('pfc_staging'), true);
  assert.equal(requiresMigrationBackup('pfc_staging_test'), false);
  assert.throws(() => assertStagingContentTarget('pfc_staging_test'));
  assert.doesNotThrow(() => assertStagingContentTarget('pfc_staging'));
  assert.throws(() => assertRestoreEnvironment('pfc_staging', 'pfc_staging_test'));
  assert.throws(() => assertRestoreEnvironment('pfc_staging', 'pfc_dev_17'));
  assert.throws(() => assertRestoreEnvironment('pfc', 'pfc_staging'));
  assert.doesNotThrow(() => assertRestoreEnvironment('pfc_staging', 'pfc_staging'));
});

test('staging creation alone can use local working credentials for the maintenance connection', () => {
  for (const name of ['pfc_staging', 'pfc_staging_test']) {
    const target = resolveLocalCreationTarget(name, env);
    assert.equal(target.name, name);
    assert.equal(target.user, 'postgres');
    assert.equal(new URL(target.url).pathname, '/' + name);
    assert.equal(new URL(maintenanceTarget(target).url).pathname, '/postgres');
    assert.equal(
      resolveLocalCreationTarget(name, {
        DATABASE_URL: 'postgresql://staging:dummy@localhost:5433/' + name,
      }).port,
      5433,
    );
    assert.throws(() => resolveLocalTarget(name, env));
    for (const DATABASE_URL of [
      'postgresql://postgres:dummy@example.org/pfc',
      'postgresql://postgres:dummy@localhost/pfc_prod',
      'postgresql://postgres:dummy@host.docker.internal/pfc',
      'postgresql://postgres:dummy@localhost/pfc_test',
      'postgresql://postgres:dummy@localhost/pfc?host=remote',
      '',
    ])
      assert.throws(() => resolveLocalCreationTarget(name, { DATABASE_URL }));
  }
  for (const name of ['pfc_prod', 'postgres', 'other', 'pfc;drop', undefined])
    assert.throws(() => resolveLocalCreationTarget(name, env));
  assert.throws(() =>
    resolveLocalCreationTarget('pfc_staging', {
      DATABASE_URL: 'postgresql://qa:dummy@localhost/pfc_staging_test',
    }),
  );
  assert.throws(() => resolveLocalCreationTarget('pfc_test', env));
});
