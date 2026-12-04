import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isSmokeMode, resolveRuntimeDatabase } from './runtime-target.ts';
import { assertRuntimeIdentity } from './runtime-connection.ts';

const url = (name: string, host = '127.0.0.1') =>
  'postgresql://runtime:synthetic@' + host + ':5432/' + name;

test('smoke is explicit and missing database configuration never implies smoke', () => {
  assert.equal(isSmokeMode({ NODE_ENV: 'production' }), false);
  assert.equal(resolveRuntimeDatabase({ SMOKE_MODE: '1' }), undefined);
  assert.throws(() => resolveRuntimeDatabase({ NODE_ENV: 'production' }));
  assert.throws(() =>
    resolveRuntimeDatabase({ SMOKE_MODE: '1', DATABASE_URL: url('pfc_staging') }),
  );
  assert.throws(() => resolveRuntimeDatabase({ SMOKE_MODE: 'bad' }));
});

test('the same runtime contract works without deployment-specific variables', () => {
  for (const name of ['pfc', 'pfc_dev_17', 'pfc_staging', 'pfc_staging_test', 'pfc_prod']) {
    assert.equal(
      resolveRuntimeDatabase({ NODE_ENV: 'production', DATABASE_URL: url(name) })?.name,
      name,
    );
  }
  for (const name of ['pfc_staging', 'pfc_staging_test', 'pfc_prod', 'pfc_test', 'pfc_test_17']) {
    assert.throws(() =>
      resolveRuntimeDatabase({ NODE_ENV: 'development', DATABASE_URL: url(name) }),
    );
  }
  assert.equal(
    resolveRuntimeDatabase({ NODE_ENV: 'development', DATABASE_URL: url('pfc') })?.name,
    'pfc',
  );
});

test('local Docker accepts only explicit isolated staging databases and Docker host', () => {
  for (const name of ['pfc_staging', 'pfc_staging_test']) {
    assert.equal(
      resolveRuntimeDatabase({ DATABASE_URL: url(name, 'host.docker.internal') }, true)?.name,
      name,
    );
  }
  for (const value of [
    url('pfc_staging'),
    url('pfc_staging', 'example.org'),
    url('pfc_staging', 'host.docker.internal') + '?host=remote',
    url('pfc_prod', 'host.docker.internal'),
    url('pfc', 'host.docker.internal'),
    url('pfc_test', 'host.docker.internal'),
    '',
  ]) {
    assert.throws(() => resolveRuntimeDatabase({ DATABASE_URL: value }, true));
  }
  assert.throws(() => resolveRuntimeDatabase({}, true));
  assert.throws(() => resolveRuntimeDatabase({ TEST_DATABASE_URL: url('pfc_staging') }, true));
});

test('runtime database identity must match target before application work', () => {
  const target = resolveRuntimeDatabase({ DATABASE_URL: url('pfc_prod') })!;
  const identity = {
    database: 'pfc_prod',
    username: 'runtime',
    session_username: 'runtime',
    address: '127.0.0.1',
    port: 5432,
  };
  assert.doesNotThrow(() => assertRuntimeIdentity(target, identity));
  for (const changed of [
    { database: 'pfc_staging' },
    { username: 'other' },
    { session_username: 'other' },
    { address: '192.0.2.1' },
    { port: 5433 },
  ]) {
    assert.throws(() => assertRuntimeIdentity(target, { ...identity, ...changed }));
  }
});
