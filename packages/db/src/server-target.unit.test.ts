import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, chmodSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { nodeSupported, parseServerOptions, verifyArtifact } from '../scripts/server-db.ts';
import { planConfirmation, requirePlan } from './server-migration.ts';
import { readMigrationCredentials, resolveServerTarget } from './server-target.ts';

const url = 'postgresql://pfc_staging_migrate:dummy@127.0.0.1:5432/pfc_staging';
const revision = 'a'.repeat(40);
const release = '2026-12-07T09-00-00-000Z_aaaaaaaaaaaa';

test('server DB operations accept only stable supported Node versions', () => {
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

test('server targets require exact environment, role, database and loopback port', () => {
  assert.equal(
    resolveServerTarget('staging', 'pfc_staging', 5432, url).user,
    'pfc_staging_migrate',
  );
  assert.equal(
    resolveServerTarget('production', 'pfc_prod', 5432, url.replaceAll('pfc_staging', 'pfc_prod'))
      .name,
    'pfc_prod',
  );
  for (const wrong of [
    url.replace('127.0.0.1', 'localhost'),
    url.replace('127.0.0.1', 'example.org'),
    url.replace('_migrate', '_runtime'),
    url.replace(':5432', ':5433'),
    url.replace('/pfc_staging', '/pfc_prod'),
    url + '?sslmode=disable',
    url + '#fragment',
    url.replace(':dummy', ''),
  ])
    assert.throws(() => resolveServerTarget('staging', 'pfc_staging', 5432, wrong));
  assert.throws(() => resolveServerTarget('production', 'pfc_staging', 5432, url));
  assert.throws(() => resolveServerTarget('dev', 'pfc_staging', 5432, url));
});

test(
  'credential file must be private, regular, and contain exactly one URL',
  { skip: process.platform !== 'linux' },
  () => {
    const directory = mkdtempSync(join(tmpdir(), 'pfc-db-credentials-'));
    try {
      const path = join(directory, 'db.env');
      writeFileSync(path, 'DATABASE_URL=' + url + '\n', { mode: 0o600 });
      assert.equal(readMigrationCredentials(path), url);
      chmodSync(path, 0o644);
      assert.throws(() => readMigrationCredentials(path));
      chmodSync(path, 0o600);
      symlinkSync(path, join(directory, 'link'));
      assert.throws(() => readMigrationCredentials(join(directory, 'link')));
      writeFileSync(path, 'DATABASE_URL=' + url + '\nOTHER=1\n');
      assert.throws(() => readMigrationCredentials(path));
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  },
);

test('server CLI demands target and artifact identity, and confirms mutations only', () => {
  const base = [
    '--host=shared',
    '--environment=staging',
    '--db=pfc_staging',
    '--port=5432',
    '--release=' + release,
    '--revision=' + revision,
    '--config=' + join(tmpdir(), 'db.env'),
    '--backup-dir=' + tmpdir(),
  ];
  const confirm = '--confirm=' + 'b'.repeat(64);
  assert.equal(parseServerOptions(['plan', ...base]).command, 'plan');
  assert.throws(() => parseServerOptions(['plan', ...base, confirm]));
  assert.throws(() => parseServerOptions(['plan', ...base, '--host=other']));
  assert.throws(() => parseServerOptions(['migrate', ...base]));
  assert.equal(parseServerOptions(['migrate', ...base, confirm]).command, 'migrate');
  assert.throws(() => parseServerOptions(['plan', ...base.slice(1)]));
  assert.equal(parseServerOptions(['regular-list', ...base]).command, 'regular-list');
  assert.throws(() => parseServerOptions(['regular-backup', ...base]));
  assert.equal(
    parseServerOptions(['regular-backup', ...base, '--confirm=pfc_staging']).command,
    'regular-backup',
  );
  assert.throws(() => parseServerOptions(['regular-restore', ...base, '--confirm=pfc_staging']));
  assert.equal(
    parseServerOptions(['regular-restore', ...base, '--confirm=pfc_staging', '--file=test.dump'])
      .file,
    'test.dump',
  );
  assert.throws(() => parseServerOptions(['plan', ...base, '--file=test.dump']));
  const seed = '--set=todo-categories';
  const targetConfirmation = '--confirm=pfc_staging';
  assert.equal(parseServerOptions(['seed-plan', ...base, seed]).set?.name, 'todo-categories');
  assert.equal(
    parseServerOptions(['seed-apply', ...base, seed, targetConfirmation]).command,
    'seed-apply',
  );
  assert.equal(
    parseServerOptions(['seed-remove', ...base, seed, targetConfirmation]).command,
    'seed-remove',
  );
  const content = ['--content-root=' + tmpdir(), '--package=' + join(tmpdir(), 'pkg')];
  assert.equal(parseServerOptions(['content-plan', ...base, ...content]).command, 'content-plan');
  assert.equal(
    parseServerOptions(['content-apply', ...base, ...content, targetConfirmation]).command,
    'content-apply',
  );
  for (const args of [
    ['seed-plan', ...base],
    ['seed-plan', ...base, seed, targetConfirmation],
    ['seed-apply', ...base, seed, confirm],
    ['seed-remove', ...base, seed],
    ['content-plan', ...base, ...content, seed],
    ['content-apply', ...base, ...content],
    ['content-apply', ...base, ...content, '--confirm=pfc_prod'],
    ['content-plan', ...base, '--content-root=relative', content[1]],
    ['migrate', ...base, confirm, seed],
    ['plan', ...base, ...content],
  ])
    assert.throws(() => parseServerOptions(args));
  assert.doesNotThrow(() =>
    verifyArtifact(release, revision, JSON.stringify({ kind: 'db-toolkit', release, revision })),
  );
  assert.throws(() =>
    verifyArtifact(release, revision, JSON.stringify({ kind: 'web', release, revision })),
  );
  const digest = planConfirmation({ target: 'staging', pending: ['0001'] });
  assert.doesNotThrow(() => requirePlan(digest, digest));
  assert.throws(() =>
    requirePlan(planConfirmation({ target: 'production', pending: ['0001'] }), digest),
  );
  assert.throws(() => requirePlan(digest, undefined));
});
