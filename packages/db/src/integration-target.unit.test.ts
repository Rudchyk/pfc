import assert from 'node:assert/strict';
import { test } from 'node:test';

import { assertIntegrationBaseline, resolveIntegrationTarget } from './integration-target.ts';

const env = {
  DATABASE_URL: 'postgres://tester:synthetic@localhost:5432/pfc_test',
};

test('integration selects only an explicitly named local test database', () => {
  for (const name of ['pfc_test', 'pfc_test_13']) {
    const target = resolveIntegrationTarget(['--db=' + name], env);
    assert.equal(target.name, name);
    assert.equal(target.host, '127.0.0.1');
    assert.equal(target.user, 'tester');
    assert.equal(new URL(target.url).pathname, '/' + name);
  }
  assert.equal(resolveIntegrationTarget(['--db', 'pfc_test'], env).name, 'pfc_test');
});

test('integration refuses missing, protected, malformed or repeated targets', () => {
  for (const args of [
    [],
    ['--db'],
    ['--db='],
    ['--db=pfc'],
    ['--db=pfc_dev_13'],
    ['--db=postgres'],
    ['--db=pfc_test_'],
    ['--db=pfc_test\n'],
    ['--db=pfc_test;drop'],
    ['--db=pfc_test_' + 'a'.repeat(60)],
    ['--db=pfc_test', '--db=pfc_test_13'],
    ['--db=pfc_test', '--confirm=pfc_test'],
    ['--db=pfc_test', 'extra'],
  ]) {
    assert.throws(() => resolveIntegrationTarget(args, env));
  }
});

test('integration never falls back to working credentials or accepts remote URLs', () => {
  for (const DATABASE_URL of [
    'postgres://working:synthetic@127.0.0.1:5432/pfc',
    'postgres://tester:synthetic@example.com/pfc_test',
    'postgres://tester:synthetic@localhost/pfc_test_13',
    'postgres://tester:synthetic@localhost/pfc_test?sslmode=require',
  ]) {
    assert.throws(() => resolveIntegrationTarget(['--db=pfc_test'], { DATABASE_URL }));
  }
  assert.throws(() =>
    resolveIntegrationTarget(['--db=pfc_test'], { TEST_DATABASE_URL: env.DATABASE_URL }),
  );
});

const migrated = { executed: ['0001-baseline'], pending: [], unknown: [] };
const empty = { todos: '0', categories: '0' };

test('integration baseline requires current schema and no application data', () => {
  assert.doesNotThrow(() => assertIntegrationBaseline(migrated, empty));
  for (const status of [
    { ...migrated, executed: [] },
    { ...migrated, pending: ['0002'] },
    { ...migrated, unknown: ['unexpected'] },
  ]) {
    assert.throws(() => assertIntegrationBaseline(status, empty));
  }
  for (const counts of [
    undefined,
    { ...empty, todos: '1' },
    { ...empty, categories: '10' },
    { ...empty, todos: 'invalid' },
  ]) {
    assert.throws(() => assertIntegrationBaseline(migrated, counts));
  }
});

test('staging integration accepts the QA base or exact staging-test profile only', () => {
  const target = resolveIntegrationTarget(['--db=pfc_staging_test'], {
    DATABASE_URL: 'postgres://stagingqa:synthetic@localhost/pfc_staging_test',
  });
  assert.equal(target.user, 'stagingqa');
  assert.equal(target.name, 'pfc_staging_test');
  const defaultTarget = resolveIntegrationTarget(['--db=pfc_staging_test'], env);
  assert.equal(defaultTarget.user, 'tester');
  assert.equal(new URL(defaultTarget.url).pathname, '/pfc_staging_test');
  for (const DATABASE_URL of [
    'postgres://working:synthetic@localhost/pfc',
    'postgres://staging:synthetic@localhost/pfc_staging',
  ])
    assert.throws(() => resolveIntegrationTarget(['--db=pfc_staging_test'], { DATABASE_URL }));
  for (const name of ['pfc_staging', 'pfc_prod'])
    assert.throws(() => resolveIntegrationTarget(['--db=' + name], env));
});
