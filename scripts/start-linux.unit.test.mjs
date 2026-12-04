import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { artifactName } from './release-storage.mjs';
import {
  parseStartOptions,
  runtimeEnvironment,
  startLinux,
  verifyRelease,
} from './start-linux.mjs';

const revision = 'a'.repeat(40);
const name = '2026-12-04T12-34-56-789Z_aaaaaaaaaaaa';
const payload = 'synthetic archive';
const hash = createHash('sha256').update(payload).digest('hex');
const args = ['--release=' + name];

function fixture(t, storage = 'releases') {
  const root = mkdtempSync(join(tmpdir(), 'linux-runtime-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = join(root, storage, 'web', name);
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, artifactName), payload);
  writeFileSync(join(directory, artifactName + '.sha256'), hash + '  ' + artifactName + '\n');
  writeFileSync(join(directory, 'revision.txt'), revision + '\n');
  return { root, directory };
}

test('requires exact release selection and validates optional port and profile', () => {
  assert.deepEqual(parseStartOptions(args), { release: name, port: 3017, env: 'smoke' });
  assert.deepEqual(parseStartOptions([...args, '--port=9000', '--env=qa']), {
    release: name,
    port: 9000,
    env: 'qa',
  });
  for (const invalid of [
    [],
    ['--release=../escape'],
    [...args, '--release=' + name],
    [...args, '--port=80'],
    [...args, '--port=65536'],
    [...args, '--port=1e4'],
    [...args, '--env=production'],
    [...args, '--unknown=yes'],
  ]) {
    assert.throws(() => parseStartOptions(invalid));
  }
});

test('verifies an existing release without requiring the current Git revision or rebuilding', async (t) => {
  const { root, directory } = fixture(t, 'releases/custom');
  assert.deepEqual(await verifyRelease(root, name, 'releases/custom'), { directory, revision });
  await assert.rejects(verifyRelease(root, name, 'missing'), /under releases/);
  await assert.rejects(verifyRelease(root, name, 'releases/missing'), /existing regular directory/);
  assert.equal(existsSync(join(root, 'releases/missing')), false);
});

test('corrupt or missing archive metadata prevents every Docker invocation', async (t) => {
  for (const file of [artifactName, artifactName + '.sha256', 'revision.txt']) {
    for (const missing of [false, true]) {
      const { root, directory } = fixture(t);
      const path = join(directory, file);
      if (missing) rmSync(path);
      else writeFileSync(path, 'wrong');
      let called = false;
      await assert.rejects(
        startLinux(root, args, {
          releasesDir: '',
          run: () => {
            called = true;
          },
        }),
      );
      assert.equal(called, false);
    }
  }
});

test('a redirected release directory is refused', async (t) => {
  const { root, directory } = fixture(t);
  const renamed = join(root, 'another');
  mkdirSync(renamed);
  rmSync(directory, { recursive: true });
  try {
    symlinkSync(renamed, directory, 'junction');
  } catch (error) {
    if (error.code === 'EPERM' || error.code === 'EACCES') {
      t.skip('Directory link unavailable on this host.');
      return;
    }
    throw error;
  }
  await assert.rejects(verifyRelease(root, name, ''), /regular directory/);
});

test('explicit runtime profiles use only their own files and allowed keys', (t) => {
  const { root } = fixture(t);
  mkdirSync(join(root, 'apps/web'), { recursive: true });
  writeFileSync(
    join(root, '.env.local'),
    'TEST_ROOT_RUNTIME_VAR=local-root\nDATABASE_URL=synthetic-local\n',
  );
  writeFileSync(
    join(root, 'apps/web/.env.local'),
    'TEST_WEB_RUNTIME_VAR=local-web\nNEXT_TEST_WEB_VAR=local-next\n',
  );
  writeFileSync(
    join(root, '.env.qa.local'),
    'TEST_ROOT_RUNTIME_VAR=qa-root\nTEST_DATABASE_URL=synthetic-qa\n',
  );
  writeFileSync(join(root, 'apps/web/.env.qa.local'), 'TEST_WEB_RUNTIME_VAR=qa-web\n');
  assert.deepEqual(runtimeEnvironment(root, 'local'), {
    TEST_ROOT_RUNTIME_VAR: 'local-root',
    TEST_WEB_RUNTIME_VAR: 'local-web',
    NEXT_TEST_WEB_VAR: 'local-next',
  });
  assert.deepEqual(runtimeEnvironment(root, 'qa'), {
    TEST_ROOT_RUNTIME_VAR: 'qa-root',
    TEST_WEB_RUNTIME_VAR: 'qa-web',
  });
  assert.deepEqual(runtimeEnvironment(root, 'smoke'), {
    TEST_ROOT_RUNTIME_VAR: 'smoke-root',
    TEST_WEB_RUNTIME_VAR: 'smoke-web',
    NEXT_TEST_WEB_VAR: 'smoke-next',
  });
});

test('Docker runs the verified artifact read-only, production mode and loopback only', async (t) => {
  const { root, directory } = fixture(t);
  let calls = 0;
  await startLinux(root, [...args, '--port=8081'], {
    releasesDir: '',
    run: (dockerArgs, options) => {
      calls++;
      assert.equal(options.cwd, root);
      assert.deepEqual(dockerArgs.slice(0, 7), [
        'run',
        '--rm',
        '--init',
        '--user',
        'node',
        '--platform',
        'linux/amd64',
      ]);
      assert.equal(dockerArgs[dockerArgs.indexOf('--publish') + 1], '127.0.0.1:8081:3000');
      const mount = dockerArgs[dockerArgs.indexOf('--mount') + 1];
      assert.ok(mount.includes(directory));
      assert.ok(mount.endsWith(',target=/release,readonly'));
      assert.ok(dockerArgs.includes('NODE_ENV=production'));
      assert.ok(dockerArgs.includes('node:24.20.0-bookworm-slim'));
      assert.ok(dockerArgs.at(-1).includes('sha256sum -c'));
      assert.ok(dockerArgs.at(-1).endsWith('exec node apps/web/server.js'));
      assert.equal(options.env.TEST_ROOT_RUNTIME_VAR, 'smoke-root');
      assert.equal(options.env.DATABASE_URL, undefined);
      assert.equal(options.env.TEST_DATABASE_URL, undefined);
      assert.ok(!dockerArgs.some((arg) => /DATABASE_URL|smoke-root/.test(arg)));
    },
  });
  assert.equal(calls, 1);
});
