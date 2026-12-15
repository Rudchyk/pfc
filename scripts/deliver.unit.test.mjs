import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { checksum } from './release-storage.mjs';
import { deliver, parseDelivery } from './deliver.mjs';

const revision = 'a'.repeat(40);
const release = '2026-12-07T09-00-00-000Z_aaaaaaaaaaaa';
const newer = '2026-12-07T10-00-00-000Z_aaaaaaaaaaaa';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'pfc-deliver-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'delivery.config.json'), JSON.stringify({ host: 'shared' }));
  const calls = [];
  const run = (command, argv, options) => {
    calls.push([command, argv, options]);
    return '/home/operator/pfc-delivery.Abc123\n';
  };
  async function publish(name, kind = 'web', rev = revision) {
    const directory = join(root, 'releases', kind, name);
    mkdirSync(directory, { recursive: true });
    const artifactName = kind === 'web' ? 'web-standalone.tar.gz' : 'db-toolkit.tar.gz';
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
  assert.deepEqual(parseDelivery([], false, { host: 'shared' }), { host: 'shared', app: 'web' });
  assert.deepEqual(
    parseDelivery(['--host=other', '--app=web', '--release=' + release], false, { host: 'shared' }),
    {
      host: 'other',
      app: 'web',
      release,
    },
  );
  assert.deepEqual(parseDelivery([], true, { host: 'shared' }), {
    host: 'shared',
    kind: 'db-toolkit',
  });
  for (const invalid of [
    ['--host=shared', '--host=other'],
    ['--host=-oProxyCommand=x'],
    ['--host='],
    ['--app=unknown'],
    ['--app=astro'],
    ['--environment=staging'],
    ['--release='],
    ['--release=' + release, '--release=' + release],
  ])
    assert.throws(() => parseDelivery(invalid, false, { host: 'shared' }));
  assert.throws(() => parseDelivery(['--app=web'], true, { host: 'shared' }));
});

test('default selects newest verified app artifact, explicit selection can deliver an older release', async (t) => {
  const { root, calls, run, publish } = fixture(t);
  const old = await publish(release);
  const latest = await publish(newer);
  await publish('2026-12-07T11-00-00-000Z_aaaaaaaaaaaa', 'db-toolkit');
  mkdirSync(join(root, 'releases/web/.pending-1234'), { recursive: true });
  const result = await deliver(root, [], { run, releasesDir: '' });
  assert.equal(result.release, newer);
  assert.equal(result.host, 'shared');
  assert.equal(result.app, 'web');
  assert.equal(result.sha256, latest.digest);
  assert.equal(result.revision, revision);
  assert.equal(Object.hasOwn(result, 'environment'), false);
  assert.deepEqual(
    calls.map(([command]) => command),
    ['ssh', 'scp', 'ssh'],
  );
  assert.equal(calls[1][1].at(-2), './web-standalone.tar.gz');
  assert.equal(calls[1][2].cwd, latest.directory);
  assert.equal(calls[1][1].at(-1), 'shared:/home/operator/pfc-delivery.Abc123/');
  assert.ok(
    calls[2][1].at(-1).includes(
      JSON.stringify({
        kind: 'web',
        release: newer,
        revision,
        sha256: latest.digest,
      }),
    ),
  );
  assert.match(
    calls[2][1].at(-1),
    /chmod 600 -- '\/home\/operator\/pfc-delivery\.Abc123\/web-standalone\.tar\.gz' && printf/,
  );
  assert.match(calls[2][1].at(-1), /delivery\.json'$/);
  calls.length = 0;
  const pinned = await deliver(root, ['--release=' + release, '--host=other'], {
    run,
    releasesDir: '',
  });
  assert.equal(pinned.release, release);
  assert.equal(pinned.sha256, old.digest);
  assert.equal(calls[1][2].cwd, old.directory);
  assert.equal(calls[1][1].at(-1), 'other:/home/operator/pfc-delivery.Abc123/');
});

test('static delivery is refused before SSH until the trusted receiver supports it', async (t) => {
  const { root, calls, run } = fixture(t);
  await assert.rejects(
    deliver(root, ['--app=astro', '--release=' + release], { run, releasesDir: '' }),
    /trusted server receiver/,
  );
  assert.equal(calls.length, 0);
});

test('invalid or ambiguous newest never silently falls back or invokes SSH', async (t) => {
  const { root, calls, run, publish } = fixture(t);
  await assert.rejects(deliver(root, [], { run, releasesDir: '' }));
  await publish(release);
  const latest = await publish(newer);
  writeFileSync(latest.archive, 'corrupt');
  await assert.rejects(deliver(root, [], { run, releasesDir: '' }), /checksum/);
  await assert.rejects(
    deliver(root, ['--release=../web'], { run, releasesDir: '' }),
    /Invalid release/,
  );
  await publish(newer.replace('aaaaaaaaaaaa', 'bbbbbbbbbbbb'), 'web', 'b'.repeat(40));
  await assert.rejects(deliver(root, [], { run, releasesDir: '' }), /ambiguous/);
  assert.equal(calls.length, 0);
});

test('migration delivery uses independent newest artifact contract and verifies before SSH', async (t) => {
  const { root, calls, run, publish } = fixture(t);
  const old = await publish(release, 'db-toolkit');
  const latest = await publish(newer, 'db-toolkit');
  await publish('2026-12-07T11-00-00-000Z_aaaaaaaaaaaa');
  const result = await deliver(root, [], { run, migration: true, releasesDir: '' });
  assert.equal(result.kind, 'db-toolkit');
  assert.equal(result.release, newer);
  assert.equal(result.sha256, latest.digest);
  assert.equal(calls[1][1].at(-2), './db-toolkit.tar.gz');
  assert.ok(
    calls[2][1]
      .at(-1)
      .includes("chmod 600 -- '/home/operator/pfc-delivery.Abc123/db-toolkit.tar.gz' && printf"),
  );
  const pinned = await deliver(root, ['--release=' + release], {
    run,
    migration: true,
    releasesDir: '',
  });
  assert.equal(pinned.sha256, old.digest);
  calls.length = 0;
  writeFileSync(latest.archive, 'corrupt');
  await assert.rejects(deliver(root, [], { run, migration: true, releasesDir: '' }), /checksum/);
  assert.equal(calls.length, 0);
});

test('configured connection defaults and explicit IP, user and port reach both transports', async (t) => {
  const { root, calls, run, publish } = fixture(t);
  await publish(release);
  writeFileSync(
    join(root, 'delivery.config.json'),
    JSON.stringify({ host: 'childbex', user: 'deploy', port: 2222 }),
  );
  const result = await deliver(root, [], { run, releasesDir: '' });
  assert.equal(result.host, 'childbex');
  assert.equal(result.user, 'deploy');
  assert.equal(result.port, 2222);
  for (const [, args] of calls) {
    assert.ok(args.includes('User=deploy'));
    assert.ok(args.includes('Port=2222'));
    assert.ok(args.includes('StrictHostKeyChecking=yes'));
    assert.ok(args.includes('BatchMode=yes'));
  }
  calls.length = 0;
  await deliver(root, ['--host=192.0.2.10'], { run, releasesDir: '' });
  for (const [, args] of calls) {
    assert.ok(!args.some((arg) => arg.startsWith('User=') || arg.startsWith('Port=')));
  }
  calls.length = 0;
  await deliver(root, ['--host=2001:db8::10', '--user=operator', '--port=2200'], {
    run,
    releasesDir: '',
  });
  assert.ok(calls[0][1].includes('2001:db8::10'));
  assert.equal(calls[1][1].at(-1), '[2001:db8::10]:/home/operator/pfc-delivery.Abc123/');
  for (const [, args] of calls) {
    assert.ok(args.includes('User=operator'));
    assert.ok(args.includes('Port=2200'));
  }
  calls.length = 0;
  for (const args of [
    ['--host=user@host'],
    ['--host=host/path'],
    ['--host=ssh://host'],
    ['--user=-oX'],
    ['--user=x@y'],
    ['--port=0'],
    ['--port=65536'],
    ['--port=2.2'],
    ['--target=shared'],
  ]) {
    await assert.rejects(deliver(root, args, { run, releasesDir: '' }));
  }
  writeFileSync(join(root, 'delivery.config.json'), JSON.stringify({ host: '-invalid' }));
  await assert.rejects(deliver(root, [], { run, releasesDir: '' }));
  assert.equal(calls.length, 0);
});

test('failed permission normalization never reports a successful delivery', async (t) => {
  const { root, publish } = fixture(t);
  await publish(release);
  const calls = [];
  await assert.rejects(
    deliver(root, [], {
      releasesDir: '',
      run(command, args) {
        calls.push(command);
        if (calls.length === 3) {
          assert.ok(args.at(-1).includes('chmod 600 -- '));
          throw new Error('ssh transport failed.');
        }
        return '/home/operator/pfc-delivery.Abc123\n';
      },
    }),
    /ssh transport failed/,
  );
  assert.deepEqual(calls, ['ssh', 'scp', 'ssh']);
});

test('content delivery validates a private package and publishes only its checksummed JSON', async (t) => {
  const { root, calls } = fixture(t);
  const packageDir = join(root, 'packages/db/content/todo-example');
  mkdirSync(packageDir, { recursive: true });
  const manifest = { id: 'todo-example', schemaVersion: 1, type: 'todos' };
  const data = [
    {
      id: 'f1ac5723-6bb6-48a3-a02a-39bdcba1cc01',
      title: 'Synthetic',
      categoryCode: 'other',
      completed: false,
    },
  ];
  writeFileSync(join(packageDir, 'manifest.json'), JSON.stringify(manifest));
  writeFileSync(join(packageDir, 'data.json'), JSON.stringify(data));
  writeFileSync(join(packageDir, 'private-extra.txt'), 'never delivered');
  let temp;
  const result = await deliver(root, ['--package=todo-example'], {
    content: true,
    run(command, args, options) {
      calls.push([command, args]);
      if (command === 'scp') {
        temp = options.cwd;
        assert.equal(args.at(-2), './content.json');
        const payload = JSON.parse(readFileSync(join(temp, 'content.json'), 'utf8'));
        assert.deepEqual(payload, { manifest, data });
        assert.equal(existsSync(join(temp, 'private-extra.txt')), false);
      }
      return '/home/operator/pfc-content.Abc123\n';
    },
  });
  assert.equal(result.kind, 'content');
  assert.equal(result.package, 'todo-example');
  assert.match(result.sha256, /^[a-f0-9]{64}$/);
  assert.equal(result.revision, undefined);
  assert.equal(existsSync(temp), false);
  assert.ok(
    calls[2][1]
      .at(-1)
      .includes(
        JSON.stringify({ kind: 'content', package: 'todo-example', sha256: result.sha256 }),
      ),
  );
  calls.length = 0;
  for (const args of [
    [],
    ['--package=../todo-example'],
    ['--package=todo-example', '--release=latest'],
  ]) {
    await assert.rejects(
      deliver(root, args, {
        content: true,
        run() {
          assert.fail('SSH called');
        },
      }),
    );
  }
  writeFileSync(join(packageDir, 'manifest.json'), JSON.stringify({ ...manifest, id: 'other' }));
  await assert.rejects(
    deliver(root, ['--package=todo-example'], {
      content: true,
      run() {
        assert.fail('SSH called');
      },
    }),
    /identity mismatch/,
  );
});
