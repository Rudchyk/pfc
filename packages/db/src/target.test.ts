import assert from 'node:assert/strict';
import { test } from 'node:test';

import { assertIdentity, maintenanceTarget, resolveLocalTarget } from './target.ts';

const env = {
  DATABASE_URL: 'postgresql://postgres:dummy@127.0.0.1:5432/pfc',
  TEST_DATABASE_URL: 'postgresql://tester:dummy@localhost:5433/pfc_test',
};

test('explicit local targets select the corresponding profile', () => {
  assert.equal(resolveLocalTarget('pfc', env).name, 'pfc');
  assert.equal(resolveLocalTarget('pfc_dev_sample', env).name, 'pfc_dev_sample');
  const target = resolveLocalTarget('pfc_test_sample', env);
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
