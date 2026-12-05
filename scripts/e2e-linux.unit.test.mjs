import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  parseE2eOptions,
  resolveE2eTarget,
  assertContainerEnvironment,
  runScenario,
  e2eLinux,
} from './e2e-linux.mjs';
import { findRuntime } from './release-runtime.mjs';

const url = 'postgresql://qa:synthetic@host.docker.internal:5432/pfc_staging_test';
const args = ['--env=runtime-env/web.env.e2e', '--port=9999'];
const release = '2026-12-05T12-00-00-000Z_aaaaaaaaaaaa';
const revision = 'a'.repeat(40);
const id = 'b'.repeat(64);
const payload = 'synthetic archive';
const digest = createHash('sha256').update(payload).digest('hex');
const runtime = { id, name: release, revision, digest };

test('requires an explicit staging-test runtime file; rejects other options and targets', () => {
  assert.equal(parseE2eOptions(args).port, 9999);
  for (const a of [
    [],
    ['--port=9999'],
    [...args, '--env=other'],
    [...args, '--url=https://example.com'],
  ])
    assert.throws(() => parseE2eOptions(a));
  const target = resolveE2eTarget({ DATABASE_URL: url });
  assert.equal(target.name, 'pfc_staging_test');
  assert.equal(target.host, '127.0.0.1');
  for (const invalid of [
    '',
    url.replace('staging_test', 'staging'),
    url.replace('staging_test', 'test'),
    url.replace('staging_test', 'prod'),
    url.replace('host.docker.internal', 'remote.example'),
  ])
    assert.throws(() => resolveE2eTarget({ DATABASE_URL: invalid }));
});

test('runtime verification refuses smoke for E2E and explicit runtime for Lighthouse', () => {
  const inspect = (profile) => (cmd) => {
    if (cmd[0] === 'context') return 'unix:///var/run/docker.sock';
    if (cmd[0] === 'ps') return id;
    return JSON.stringify({
      app: 'web',
      name: release,
      revision,
      sha256: digest,
      profile,
      running: true,
      port: '9999',
      ports: { '3000/tcp': [{ HostIp: '127.0.0.1', HostPort: '9999' }] },
      mounts: [{ Type: 'bind', Destination: '/release', RW: false }],
    });
  };
  const options = parseE2eOptions(args);
  assert.deepEqual(findRuntime(options, inspect('explicit'), {}, 'explicit'), runtime);
  assert.throws(() => findRuntime(options, inspect('smoke'), {}, 'explicit'));
  assert.throws(() => findRuntime(options, inspect('explicit'), {}));
});

test('exact container environment comparison transports secret only through stdin and refuses mismatch', () => {
  assertContainerEnvironment(id, url, (cmd, argv, options) => {
    assert.equal(cmd, 'docker');
    assert.equal(argv[2], id);
    assert.ok(!argv.join(' ').includes(url));
    assert.equal(options.input, url);
    assert.deepEqual(options.stdio, ['pipe', 'ignore', 'ignore']);
    return { status: 0 };
  });
  assert.throws(() => assertContainerEnvironment(id, url, () => ({ status: 1 })), /does not match/);
});

test('no DB access or browser execution for invalid archive, mismatched environment, or wrong target', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'pfc-e2e-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'releases', 'web', release);
  mkdirSync(dir, { recursive: true });
  const archive = 'web-standalone.tar.gz';
  writeFileSync(join(dir, archive), payload);
  writeFileSync(join(dir, archive + '.sha256'), digest + '  ' + archive + '\n');
  writeFileSync(join(dir, 'revision.txt'), revision + '\n');
  const deps = {
    loadRuntime: () => ({ DATABASE_URL: url }),
    runtime: () => runtime,
    compareEnvironment: () => {},
    databaseRun: () => assert.fail('must not connect'),
    browser: () => assert.fail('must not launch'),
  };
  await assert.rejects(
    e2eLinux(root, args, { ...deps, runtime: () => ({ ...runtime, digest: 'c'.repeat(64) }) }),
    /does not match/,
  );
  await assert.rejects(
    e2eLinux(root, args, {
      ...deps,
      compareEnvironment: () => {
        throw new Error('mismatch');
      },
    }),
    /mismatch/,
  );
  await assert.rejects(
    e2eLinux(root, args, {
      ...deps,
      loadRuntime: () => ({ DATABASE_URL: url.replace('staging_test', 'staging') }),
    }),
    /staging-test/,
  );
});

test('browser failure cleans only exact owned marker and titles and verifies baseline', async () => {
  const calls = [];
  const original = { executed: ['0001'], pending: [], unknown: [] };
  let markerRow, titles;
  const todos = {
    destroy: async ({ where }) => {
      assert.deepEqual(where, { categoryCode: markerRow.code, title: titles });
      calls.push('delete owned todos');
    },
  };
  const categories = {
    create: async (row) => {
      markerRow = row;
      calls.push('create marker');
    },
    destroy: async ({ where }) => {
      assert.deepEqual(where, markerRow);
      calls.push('delete marker');
    },
  };
  const deps = {
    readBaseline: async () => {
      calls.push('baseline');
      return original;
    },
    seed: async (_db, _set, action) => {
      calls.push(action);
    },
  };
  await assert.rejects(
    runScenario(
      {},
      original,
      todos,
      categories,
      () => {},
      async (ctx) => {
        assert.equal(ctx.marker, markerRow.code);
        titles = ctx.titles;
        assert.ok(titles.every((title) => title.startsWith(ctx.marker)));
        throw new Error('browser failed');
      },
      {},
      deps,
    ),
    /browser failed/,
  );
  assert.deepEqual(calls, [
    'baseline',
    'apply',
    'create marker',
    'delete owned todos',
    'delete marker',
    'remove',
    'baseline',
  ]);
  await assert.rejects(
    runScenario(
      {},
      original,
      todos,
      {
        ...categories,
        destroy: async () => {
          throw new Error('conflict');
        },
      },
      () => {},
      async (ctx) => {
        titles = ctx.titles;
        throw new Error('browser failed');
      },
      {},
      deps,
    ),
    /cleanup\/baseline/,
  );
});
