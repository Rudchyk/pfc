import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import process from 'node:process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { nodeSupported } from '../infra/systemd/web-preflight.mjs';

test('web preflight accepts only stable supported Node versions', () => {
  for (const version of ['v24.23.0', 'v24.23.1', 'v24.24.0'])
    assert.equal(nodeSupported(version), true);
  for (const version of [
    'v24.20.0',
    'v24.22.9',
    'v25.0.0',
    'v23.99.0',
    'v24.23.0-rc.1',
    'v24.023.0',
    '24.23.0',
    'v24.23.0\n',
  ])
    assert.equal(nodeSupported(version), false);
});

const script = fileURLToPath(new URL('../infra/systemd/web-preflight.mjs', import.meta.url));
const safe = {
  NODE_ENV: 'production',
  HOSTNAME: '127.0.0.1',
  PORT: '7100',
  DATABASE_URL: 'postgresql://synthetic:fixture-secret@127.0.0.1:5432/pfc_prod',
};

function run(overrides = {}, target = 'production') {
  const env = { ...safe, ...overrides };
  for (const key of Object.keys(env)) if (env[key] === undefined) delete env[key];
  return spawnSync(process.execPath, [script, target], { env, encoding: 'utf8' });
}

test('production preflight accepts explicit loopback configuration without accessing a database', () => {
  for (const PORT of ['1024', '7100', '65535']) {
    const result = run({ PORT });
    assert.equal(result.status, 0);
    assert.equal(result.stderr, '');
  }
});

for (const overrides of [
  { NODE_ENV: 'development' },
  { HOSTNAME: '0.0.0.0' },
  { HOSTNAME: undefined },
  { PORT: undefined },
  { PORT: '1023' },
  { PORT: '65536' },
  { PORT: '7e3' },
  { SMOKE_MODE: '1' },
  { DATABASE_URL: undefined },
  { DATABASE_URL: safe.DATABASE_URL.replace('pfc_prod', 'pfc') },
  { DATABASE_URL: safe.DATABASE_URL.replace('pfc_prod', 'pfc_staging') },
  { DATABASE_URL: safe.DATABASE_URL.replace('127.0.0.1', 'remote.invalid') },
  { DATABASE_URL: safe.DATABASE_URL.replace(':5432', ':0') },
  { DATABASE_URL: `${safe.DATABASE_URL}?sslmode=disable` },
  { DATABASE_URL: 'invalid-fixture-secret' },
]) {
  test(`production preflight rejects unsafe ${Object.keys(overrides)[0]} configuration`, () => {
    const result = run(overrides);
    assert.equal(result.status, 78);
    assert.match(result.stderr, /^PFC web preflight:/);
    assert.doesNotMatch(result.stderr, /fixture-secret|postgresql:\/\//);
    assert.equal(result.stdout, '');
  });
}

test('staging accepts only its own database and refuses production, working and test targets', () => {
  assert.equal(
    run({ DATABASE_URL: safe.DATABASE_URL.replace('pfc_prod', 'pfc_staging') }, 'staging').status,
    0,
  );
  for (const name of ['pfc_prod', 'pfc', 'pfc_staging_test']) {
    const result = run({ DATABASE_URL: safe.DATABASE_URL.replace('pfc_prod', name) }, 'staging');
    assert.equal(result.status, 78);
    assert.doesNotMatch(result.stderr, /fixture-secret/);
  }
  assert.equal(run({}, 'unknown').status, 78);
});
