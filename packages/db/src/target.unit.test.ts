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

test('staging uses exact local credentials or its approved family base without crossing QA', () => {
  const staging = { DATABASE_URL: 'postgresql://stage:dummy@localhost/pfc_staging' };
  const qa = { DATABASE_URL: 'postgresql://qa:dummy@127.0.0.1/pfc_staging_test' };
  assert.equal(resolveLocalTarget('pfc_staging', staging).user, 'stage');
  assert.equal(resolveLocalTarget('pfc_staging_test', qa).user, 'qa');
  const qaBase = { DATABASE_URL: 'postgresql://tester:dummy@localhost/pfc_test' };
  assert.equal(resolveLocalTarget('pfc_staging', env).user, 'postgres');
  assert.equal(resolveLocalTarget('pfc_staging_test', qaBase).user, 'tester');
  assert.throws(() => resolveLocalTarget('pfc_staging_test', env));
  assert.throws(() => resolveLocalTarget('pfc_staging', qaBase));
  assert.throws(() => resolveLocalTarget('pfc_prod', env));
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
  assert.equal(requiresMigrationBackup('pfc_prod'), true);
  assert.equal(requiresMigrationBackup('pfc_staging_test'), false);
  assert.throws(() => assertStagingContentTarget('pfc_staging_test'));
  assert.doesNotThrow(() => assertStagingContentTarget('pfc_staging'));
  assert.throws(() => assertRestoreEnvironment('pfc_staging', 'pfc_staging_test'));
  assert.throws(() => assertRestoreEnvironment('pfc_staging', 'pfc_dev_17'));
  assert.throws(() => assertRestoreEnvironment('pfc', 'pfc_staging'));
  assert.doesNotThrow(() => assertRestoreEnvironment('pfc_staging', 'pfc_staging'));
});

test('staging family resolution preserves the maintenance target and rejects unsafe URLs', () => {
  for (const [name, profile] of [
    ['pfc_staging', 'pfc'],
    ['pfc_staging_test', 'pfc_test'],
  ]) {
    const target = resolveLocalTarget(name, {
      DATABASE_URL: 'postgresql://admin:dummy@localhost:5433/' + profile,
    });
    assert.equal(target.name, name);
    assert.equal(target.user, 'admin');
    assert.equal(target.port, 5433);
    assert.equal(new URL(target.url).pathname, '/' + name);
    assert.equal(new URL(maintenanceTarget(target).url).pathname, '/postgres');
    for (const DATABASE_URL of [
      'postgresql://admin:dummy@example.org/' + profile,
      'postgresql://admin:dummy@localhost/pfc_prod',
      'postgresql://admin:dummy@host.docker.internal/' + profile,
      'postgresql://admin:dummy@localhost/' + profile + '?host=remote',
      '',
    ])
      assert.throws(() => resolveLocalTarget(name, { DATABASE_URL }));
  }
});
