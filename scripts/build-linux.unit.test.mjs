import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildLinux } from './build-linux.mjs';

const revision = 'a'.repeat(40);
const now = () => new Date('2026-12-04T12:34:56.789Z');
const artifactName = 'web-standalone.tar.gz';

function fixture(t, { dirty = false, tracked = false, failure = false, empty = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'linux-build-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const calls = [];
  const payload = 'synthetic archive fixture';
  const run = (command, args, options) => {
    calls.push([command, ...args]);
    assert.equal(options.cwd, root);
    if (command === 'git') {
      if (args[0] === 'status') return dirty ? ' M README.md' : '';
      if (args[0] === 'rev-parse') return revision;
      if (args[0] === 'ls-files') return tracked ? 'releases/web/old.tar.gz' : '';
      assert.equal(args[0], 'archive');
      assert.equal(args.at(-1), revision);
      writeFileSync(args.find((arg) => arg.startsWith('--output=')).slice(9), 'source fixture');
      return '';
    }
    assert.equal(command, 'docker');
    assert.deepEqual(args.slice(0, 4), ['buildx', 'build', '--platform', 'linux/amd64']);
    assert.equal(args.at(-1), '-');
    assert.equal(typeof options.stdio[0], 'number');
    const destination = args.find((arg) => arg.startsWith('type=local,dest=')).slice(16);
    writeFileSync(join(root, destination, artifactName), empty ? '' : payload);
    if (failure) throw new Error('Docker build failed');
    return '';
  };
  return { root, calls, run, payload };
}

test('exports committed source and publishes revision and checksum with the archive', async (t) => {
  const { root, calls, run, payload } = fixture(t);
  const result = await buildLinux(root, { run, now });
  assert.equal(result, join(root, 'releases/web', '2026-12-04T12-34-56-789Z_aaaaaaaaaaaa'));
  assert.equal(readFileSync(join(result, artifactName), 'utf8'), payload);
  assert.equal(readFileSync(join(result, 'revision.txt'), 'utf8'), revision + '\n');
  const hash = createHash('sha256').update(payload).digest('hex');
  assert.equal(
    readFileSync(join(result, artifactName + '.sha256'), 'utf8'),
    `${hash}  ${artifactName}\n`,
  );
  assert.deepEqual(
    calls.map((call) => call.slice(0, 2)),
    [
      ['git', 'status'],
      ['git', 'rev-parse'],
      ['git', 'ls-files'],
      ['git', 'archive'],
      ['docker', 'buildx'],
    ],
  );
  await assert.rejects(buildLinux(root, { run, now }), /already exists/);
  assert.equal(readFileSync(join(result, artifactName), 'utf8'), payload);
});

test('refuses uncommitted changes and tracked release storage before invoking Docker', async (t) => {
  for (const settings of [{ dirty: true }, { tracked: true }]) {
    const { root, calls, run } = fixture(t, settings);
    await assert.rejects(buildLinux(root, { run, now }), /checkout changes|tracked files/);
    assert.ok(calls.every((call) => call[0] === 'git' && call[1] !== 'archive'));
  }
});

test('failed or empty build never publishes output or removes previous releases', async (t) => {
  for (const settings of [{ failure: true }, { empty: true }]) {
    const { root, run } = fixture(t, settings);
    const web = join(root, 'releases/web');
    mkdirSync(join(web, 'previous'), { recursive: true });
    writeFileSync(join(web, 'previous', artifactName), 'previous release');
    await assert.rejects(
      buildLinux(root, { run, now }),
      /Docker build failed|invalid Linux artifact/,
    );
    assert.deepEqual(readdirSync(web), ['previous']);
    assert.equal(readFileSync(join(web, 'previous', artifactName), 'utf8'), 'previous release');
  }
});
