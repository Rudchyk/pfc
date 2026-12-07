import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { checksum } from './release-storage.mjs';
import { deliverLinux, parseDelivery } from './deliver-linux.mjs';

const revision = 'a'.repeat(40);
const release = '2026-12-07T09-00-00-000Z_aaaaaaaaaaaa';
const args = ['--environment=staging', '--app=web', '--target=shared', '--release=' + release];

test('delivery requires explicit allowlisted app/environment and safe SSH alias', () => {
  assert.equal(parseDelivery(args).target, 'shared');
  for (const invalid of [
    args.slice(1),
    [...args, '--target=other'],
    args.map((arg) => (arg === '--target=shared' ? '--target=-oProxyCommand=x' : arg)),
    args.map((arg) => (arg === '--app=web' ? '--app=unknown' : arg)),
  ])
    assert.throws(() => parseDelivery(invalid));
});

test('delivery checks local archive before transport; copies only the artifact', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pfc-deliver-'));
  try {
    const directory = join(root, 'releases', 'web', release);
    mkdirSync(directory, { recursive: true });
    const archive = join(directory, 'web-standalone.tar.gz');
    writeFileSync(archive, 'fixture');
    const digest = await checksum(archive);
    writeFileSync(archive + '.sha256', digest + '  web-standalone.tar.gz\n');
    writeFileSync(join(directory, 'revision.txt'), revision);
    const calls = [];
    const run = (command, argv, options) => {
      calls.push([command, argv, options]);
      return '/home/operator/pfc-delivery.Abc123\n';
    };
    const result = await deliverLinux(root, args, { run });
    assert.equal(result.sha256, digest);
    assert.equal(result.revision, revision);
    assert.deepEqual(
      calls.map(([command]) => command),
      ['ssh', 'scp'],
    );
    assert.equal(calls[1][1].at(-2), './web-standalone.tar.gz');
    assert.equal(calls[1][2].cwd, directory);
    assert.equal(calls[1][1].at(-1), 'shared:/home/operator/pfc-delivery.Abc123/');
    calls.length = 0;
    writeFileSync(archive, 'corrupt');
    await assert.rejects(deliverLinux(root, args, { run }), /checksum/);
    assert.equal(calls.length, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('migration delivery uses separate artifact contract and verifies before SSH', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'pfc-deliver-db-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dbArgs = args.filter((arg) => arg !== '--app=web');
  assert.throws(() => parseDelivery(args, true));
  assert.throws(() => parseDelivery(dbArgs));
  assert.equal(parseDelivery(dbArgs, true).kind, 'db-migrations');
  const directory = join(root, 'releases', 'db-migrations', release);
  mkdirSync(directory, { recursive: true });
  const archive = join(directory, 'db-migrations.tar.gz');
  writeFileSync(archive, 'migration fixture');
  const digest = await checksum(archive);
  writeFileSync(archive + '.sha256', digest + '  db-migrations.tar.gz\n');
  writeFileSync(join(directory, 'revision.txt'), revision);
  const calls = [];
  const run = (command, argv) => {
    calls.push([command, argv]);
    return '/home/operator/pfc-delivery.Abc123\n';
  };
  const result = await deliverLinux(root, dbArgs, { run, migration: true, releasesDir: '' });
  assert.equal(result.kind, 'db-migrations');
  assert.equal(result.sha256, digest);
  assert.equal(calls[1][1].at(-2), './db-migrations.tar.gz');
  calls.length = 0;
  writeFileSync(archive, 'corrupt');
  await assert.rejects(
    deliverLinux(root, dbArgs, { run, migration: true, releasesDir: '' }),
    /checksum/,
  );
  assert.equal(calls.length, 0);
});
