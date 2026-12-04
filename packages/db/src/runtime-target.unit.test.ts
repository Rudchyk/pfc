import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applicationEnvironment, resolveRuntimeDatabase } from './runtime-target.ts';
import { assertRuntimeIdentity } from './runtime-connection.ts';

const url = (name: string, host = '127.0.0.1') =>
  'postgresql://runtime:synthetic@' + host + ':5432/' + name;

test('runtime roles are independent from compiled NODE_ENV and require explicit matching database', () => {
  assert.equal(applicationEnvironment({ NODE_ENV: 'development' }), 'development');
  assert.equal(applicationEnvironment({ NODE_ENV: 'production' }), 'smoke');
  assert.equal(resolveRuntimeDatabase({ NODE_ENV: 'production' }), undefined);
  for (const [mode, name] of [
    ['development', 'pfc'],
    ['development', 'pfc_dev_17'],
    ['staging', 'pfc_staging'],
    ['staging-test', 'pfc_staging_test'],
    ['production', 'pfc_prod'],
  ]) {
    assert.equal(
      resolveRuntimeDatabase({ APP_ENV: mode, NODE_ENV: 'production', DATABASE_URL: url(name) })
        ?.name,
      name,
    );
  }
  for (const [mode, name] of [
    ['staging', 'pfc'],
    ['staging-test', 'pfc_staging'],
    ['production', 'pfc_staging'],
    ['development', 'pfc_prod'],
    ['smoke', 'pfc_staging'],
    ['invalid', 'pfc_staging'],
  ]) {
    assert.throws(() => resolveRuntimeDatabase({ APP_ENV: mode, DATABASE_URL: url(name) }));
  }
});

test('local Docker accepts only explicit isolated staging profiles and Docker host', () => {
  assert.equal(
    resolveRuntimeDatabase(
      { APP_ENV: 'staging', DATABASE_URL: url('pfc_staging', 'host.docker.internal') },
      true,
    )?.name,
    'pfc_staging',
  );
  for (const value of [
    url('pfc_staging'),
    url('pfc_staging', 'example.org'),
    url('pfc_staging_test', 'host.docker.internal'),
    url('pfc_staging', 'host.docker.internal') + '?host=remote',
  ]) {
    assert.throws(() => resolveRuntimeDatabase({ APP_ENV: 'staging', DATABASE_URL: value }, true));
  }
  assert.throws(() =>
    resolveRuntimeDatabase({ APP_ENV: 'production', DATABASE_URL: url('pfc_prod') }, true),
  );
  assert.throws(() => resolveRuntimeDatabase({ APP_ENV: 'staging' }, true));
  assert.throws(() =>
    resolveRuntimeDatabase({ APP_ENV: 'staging', TEST_DATABASE_URL: url('pfc_staging') }, true),
  );
});

test('runtime database identity must match target before application work', () => {
  const target = resolveRuntimeDatabase({ APP_ENV: 'production', DATABASE_URL: url('pfc_prod') })!;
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
