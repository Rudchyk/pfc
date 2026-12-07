import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { checksum } from './release-storage.mjs';
import { deliverLinux, parseDelivery } from './deliver-linux.mjs';

const revision = 'a'.repeat(40);
const release = '2026-12-07T09-00-00-000Z_aaaaaaaaaaaa';
const newer = '2026-12-07T10-00-00-000Z_aaaaaaaaaaaa';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'pfc-deliver-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const calls = [];
  const run = (command, argv, options) => {
    calls.push([command, argv, options]);
    return '/home/operator/pfc-delivery.Abc123\n';
  };
  async function publish(name, kind = 'web', rev = revision) {
    const directory = join(root, 'releases', kind, name);
    mkdirSync(directory, { recursive: true });
    const artifactName = kind === 'web' ? 'web-standalone.tar.gz' : 'db-migrations.tar.gz';
    const archive = join(directory, artifactName);
    writeFileSync(archive, name);
    const digest = await checksum(archive);
    writeFileSync(archive + '.sha256', digest + '  ' + artifactName + '\n');
    writeFileSync(join(directory, 'revision.txt'), rev);
    return { directory, archive, digest };
  }
  return { root, calls, run, publish };
}

test('delivery uses defaults and allows explicit safe overrides; no environment selection', () => {
  assert.deepEqual(parseDelivery([]), { target: 'shared', app: 'web' });
  assert.deepEqual(parseDelivery(['--target=other', '--app=web', '--release=' + release]), {
    target: 'other',
    app: 'web',
    release,
  });
  assert.deepEqual(parseDelivery([], true), { target: 'shared', kind: 'db-migrations' });
  for (const invalid of [
    ['--target=shared', '--target=other'],
    ['--target=-oProxyCommand=x'],
    ['--target='],
    ['--app=unknown'],
    ['--environment=staging'],
    ['--release='],
    ['--release=' + release, '--release=' + release],
  ])
    assert.throws(() => parseDelivery(invalid));
  assert.throws(() => parseDelivery(['--app=web'], true));
});

test('default selects newest verified app artifact, explicit selection can deliver an older release', async (t) => {
  const { root, calls, run, publish } = fixture(t);
  const old = await publish(release);
  const latest = await publish(newer);
  await publish('2026-12-07T11-00-00-000Z_aaaaaaaaaaaa', 'db-migrations');
  mkdirSync(join(root, 'releases/web/.pending-1234'), { recursive: true });
  const result = await deliverLinux(root, [], { run, releasesDir: '' });
  assert.equal(result.release, newer);
  assert.equal(result.target, 'shared');
  assert.equal(result.app, 'web');
  assert.equal(result.sha256, latest.digest);
  assert.equal(result.revision, revision);
  assert.equal(Object.hasOwn(result, 'environment'), false);
  assert.deepEqual(
    calls.map(([command]) => command),
    ['ssh', 'scp'],
  );
  assert.equal(calls[1][1].at(-2), './web-standalone.tar.gz');
  assert.equal(calls[1][2].cwd, latest.directory);
  assert.equal(calls[1][1].at(-1), 'shared:/home/operator/pfc-delivery.Abc123/');
  calls.length = 0;
  const pinned = await deliverLinux(root, ['--release=' + release, '--target=other'], {
    run,
    releasesDir: '',
  });
  assert.equal(pinned.release, release);
  assert.equal(pinned.sha256, old.digest);
  assert.equal(calls[1][2].cwd, old.directory);
  assert.equal(calls[1][1].at(-1), 'other:/home/operator/pfc-delivery.Abc123/');
});

test('invalid or ambiguous newest never silently falls back or invokes SSH', async (t) => {
  const { root, calls, run, publish } = fixture(t);
  await assert.rejects(deliverLinux(root, [], { run, releasesDir: '' }));
  await publish(release);
  const latest = await publish(newer);
  writeFileSync(latest.archive, 'corrupt');
  await assert.rejects(deliverLinux(root, [], { run, releasesDir: '' }), /checksum/);
  await assert.rejects(
    deliverLinux(root, ['--release=../web'], { run, releasesDir: '' }),
    /Invalid release/,
  );
  await publish(newer.replace('aaaaaaaaaaaa', 'bbbbbbbbbbbb'), 'web', 'b'.repeat(40));
  await assert.rejects(deliverLinux(root, [], { run, releasesDir: '' }), /ambiguous/);
  assert.equal(calls.length, 0);
});

test('migration delivery uses independent newest artifact contract and verifies before SSH', async (t) => {
  const { root, calls, run, publish } = fixture(t);
  const old = await publish(release, 'db-migrations');
  const latest = await publish(newer, 'db-migrations');
  await publish('2026-12-07T11-00-00-000Z_aaaaaaaaaaaa');
  const result = await deliverLinux(root, [], { run, migration: true, releasesDir: '' });
  assert.equal(result.kind, 'db-migrations');
  assert.equal(result.release, newer);
  assert.equal(result.sha256, latest.digest);
  assert.equal(calls[1][1].at(-2), './db-migrations.tar.gz');
  const pinned = await deliverLinux(root, ['--release=' + release], {
    run,
    migration: true,
    releasesDir: '',
  });
  assert.equal(pinned.sha256, old.digest);
  calls.length = 0;
  writeFileSync(latest.archive, 'corrupt');
  await assert.rejects(
    deliverLinux(root, [], { run, migration: true, releasesDir: '' }),
    /checksum/,
  );
  assert.equal(calls.length, 0);
});
