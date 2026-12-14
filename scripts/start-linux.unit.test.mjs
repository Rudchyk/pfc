import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  latestRelease,
  parseStartOptions,
  runtimeEnvironment,
  startLinux,
  verifyRelease,
} from './start-linux.mjs';

const artifactName = 'web-standalone.tar.gz';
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

test('defaults to latest and validates optional explicit release, port and env path', () => {
  assert.deepEqual(parseStartOptions([]), { app: 'web', port: 3017 });
  assert.deepEqual(parseStartOptions(args), { app: 'web', release: name, port: 3017 });
  assert.deepEqual(
    parseStartOptions([...args, '--port=9999', '--env=runtime-env/web.env.staging']),
    {
      app: 'web',
      release: name,
      port: 9999,
      env: 'runtime-env/web.env.staging',
    },
  );
  for (const invalid of [
    ['--release=../escape'],
    ['--app=api'],
    ['--app=../web'],
    ['--app=__proto__'],
    ['--app='],
    ['--app=web', '--app=web'],
    [...args, '--release=' + name],
    [...args, '--port=80'],
    [...args, '--port=65536'],
    [...args, '--port=1e4'],
    [...args, '--env='],
    [...args, '--env=first', '--env=second'],
    [...args, '--unknown=yes'],
  ]) {
    assert.throws(() => parseStartOptions(invalid));
  }
});

test('verifies an existing release without requiring the current Git revision or rebuilding', async (t) => {
  const { root, directory } = fixture(t, 'releases/custom');
  assert.deepEqual(await verifyRelease(root, name, 'releases/custom'), {
    directory,
    revision,
    digest: hash,
  });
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

test('latest selection uses canonical UTC names and ignores unpublished or unrelated entries', async (t) => {
  const { root, directory } = fixture(t);
  const web = join(root, 'releases/web');
  const older = '2026-12-03T12-34-56-789Z_aaaaaaaaaaaa';
  mkdirSync(join(web, older));
  mkdirSync(join(web, '.pending-z'));
  mkdirSync(join(web, 'unrelated'));
  mkdirSync(join(root, 'releases/api', '2026-12-06T12-34-56-789Z_aaaaaaaaaaaa'), {
    recursive: true,
  });
  assert.equal(latestRelease(root, ''), name);
  let mounted;
  await startLinux(root, ['--app=web'], {
    releasesDir: '',
    run: (dockerArgs) => {
      mounted = dockerArgs[dockerArgs.indexOf('--mount') + 1];
    },
  });
  assert.ok(mounted.includes(directory));
  const newer = '2026-12-05T12-34-56-789Z_aaaaaaaaaaaa';
  mkdirSync(join(web, newer));
  assert.equal(latestRelease(root, ''), newer);
  await assert.rejects(
    startLinux(root, [], { releasesDir: '', run: () => assert.fail('must not start Docker') }),
  );
  assert.equal((await verifyRelease(root, name, '')).directory, directory);
  mkdirSync(join(web, '2026-12-05T12-34-56-789Z_bbbbbbbbbbbb'));
  assert.throws(() => latestRelease(root, ''), /ambiguous/);
});

test('no published release must fail without creating or starting anything', async (t) => {
  const { root, directory } = fixture(t);
  rmSync(directory, { recursive: true });
  await assert.rejects(
    startLinux(root, [], { releasesDir: '', run: () => assert.fail('must not start Docker') }),
    /No published/,
  );
});

test('explicit runtime env selects only its own keys and never turns into smoke', (t) => {
  const { root } = fixture(t);
  mkdirSync(join(root, 'runtime-env'));
  const path = join(root, 'runtime-env', 'web.env.staging');
  const database = 'postgresql://stage:synthetic@127.0.0.1:5432/pfc_staging';
  writeFileSync(
    path,
    'TEST_ROOT_RUNTIME_VAR=staging-root\nTEST_WEB_RUNTIME_VAR=staging-web\nDATABASE_URL=' +
      database +
      '\nSMOKE_MODE=1\nNODE_ENV=development\nGA4_MEASUREMENT_ID=G-PFCDEMO01\n',
  );
  writeFileSync(join(root, '.env.local'), 'NEXT_TEST_WEB_VAR=local-next\n');
  writeFileSync(join(root, 'runtime-env', 'arbitrary-name'), 'NEXT_TEST_WEB_VAR=custom-next\n');
  const expected = {
    DATABASE_URL: database.replace('127.0.0.1', 'host.docker.internal'),
    TEST_ROOT_RUNTIME_VAR: 'staging-root',
    TEST_WEB_RUNTIME_VAR: 'staging-web',
    GA4_MEASUREMENT_ID: 'G-PFCDEMO01',
  };
  assert.deepEqual(runtimeEnvironment(root, 'runtime-env/web.env.staging'), expected);
  assert.deepEqual(runtimeEnvironment(root, path), expected);
  writeFileSync(path, 'DATABASE_URL=' + database + '\nGA4_MEASUREMENT_ID=G-SYNTHETIC123\n');
  assert.throws(() => runtimeEnvironment(root, path), /Only the dummy GA4 ID is permitted/);
  writeFileSync(path, 'DATABASE_URL=' + database + '\n');
  assert.ok(readFileSync(path, 'utf8').includes('DATABASE_URL=' + database + '\n'));
  assert.throws(() => runtimeEnvironment(root, 'runtime-env/arbitrary-name'));
  assert.deepEqual(runtimeEnvironment(root), {
    SMOKE_MODE: '1',
    TEST_ROOT_RUNTIME_VAR: 'smoke-root',
    TEST_WEB_RUNTIME_VAR: 'smoke-web',
    NEXT_TEST_WEB_VAR: 'smoke-next',
  });
});

test('missing or nonregular explicit env files prevent Docker invocation without fallback', async (t) => {
  const { root } = fixture(t);
  for (const path of ['missing.env', 'releases', 'smoke']) {
    await assert.rejects(
      startLinux(root, ['--env=' + path], {
        releasesDir: '',
        run: () => assert.fail('must not start Docker'),
      }),
      /existing readable regular file/,
    );
  }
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
      assert.ok(dockerArgs.includes('pfc.release.app=web'));
      assert.ok(dockerArgs.includes('pfc.release.name=' + name));
      assert.ok(dockerArgs.includes('pfc.release.revision=' + revision));
      assert.ok(dockerArgs.includes('pfc.release.sha256=' + hash));
      assert.ok(dockerArgs.includes('pfc.release.profile=smoke'));
      assert.ok(dockerArgs.includes('pfc.release.port=8081'));
      assert.ok(dockerArgs.includes('node:24.23.0-bookworm-slim'));
      assert.ok(dockerArgs.at(-1).includes('sha256sum -c'));
      assert.ok(dockerArgs.at(-1).endsWith('exec node apps/web/server.js'));
      assert.equal(options.env.TEST_ROOT_RUNTIME_VAR, 'smoke-root');
      assert.equal(options.env.SMOKE_MODE, '1');
      assert.equal(options.env.DATABASE_URL, undefined);
      assert.equal(options.env.TEST_DATABASE_URL, undefined);
      assert.ok(!dockerArgs.some((arg) => /DATABASE_URL|smoke-root/.test(arg)));
    },
  });
  assert.equal(calls, 1);
});

test('explicit env file forwards only approved keys to Docker without values in arguments', async (t) => {
  const { root } = fixture(t);
  const path = join(root, 'web.env.staging');
  writeFileSync(
    path,
    'TEST_WEB_RUNTIME_VAR=staging-value\nDATABASE_URL=postgresql://stage:synthetic@localhost/pfc_staging\nTEST_DATABASE_URL=synthetic-secret\nNODE_ENV=development\nPORT=1234\n',
  );
  let called = false;
  await startLinux(root, ['--port=9999', '--env=' + path], {
    releasesDir: '',
    run: (dockerArgs, options) => {
      called = true;
      assert.equal(dockerArgs[dockerArgs.indexOf('--publish') + 1], '127.0.0.1:9999:3000');
      assert.ok(dockerArgs.includes('pfc.release.profile=explicit'));
      assert.ok(dockerArgs.includes('pfc.release.port=9999'));
      assert.ok(dockerArgs.includes('TEST_WEB_RUNTIME_VAR'));
      assert.ok(!dockerArgs.includes('TEST_ROOT_RUNTIME_VAR'));
      assert.ok(dockerArgs.includes('NODE_ENV=production'));
      assert.ok(dockerArgs.includes('PORT=3000'));
      assert.equal(options.env.TEST_WEB_RUNTIME_VAR, 'staging-value');
      assert.equal(
        options.env.DATABASE_URL,
        'postgresql://stage:synthetic@host.docker.internal/pfc_staging',
      );
      assert.equal(options.env.SMOKE_MODE, undefined);
      assert.ok(!dockerArgs.some((arg) => /synthetic-secret|staging-value|postgresql:/.test(arg)));
    },
  });
  assert.equal(called, true);
});

test('unsupported applications cannot start another application release or invoke Docker', async (t) => {
  const { root } = fixture(t);
  for (const app of ['api', 'admin', 'worker', '../web', '__proto__']) {
    await assert.rejects(
      startLinux(root, ['--app=' + app], {
        releasesDir: '',
        run: () => assert.fail('must not start Docker'),
      }),
      /Unsupported Linux release application/,
    );
  }
});

test('static artifacts cannot enter the existing Node environment loader', async (t) => {
  const { root } = fixture(t);
  await assert.rejects(
    startLinux(root, ['--app=astro', '--env=runtime.env'], {
      run: () => assert.fail('must not start Docker'),
    }),
    /Static releases do not accept --env/,
  );
  assert.throws(() => runtimeEnvironment(root, undefined, 'astro'), /do not have a runtime/);
});

test('explicit staging runtime forwards only its own validated target and never production or working DB', async (t) => {
  const { root } = fixture(t);
  const file = join(root, 'web.env.staging');
  const url = (name) => 'postgresql://stage:synthetic@127.0.0.1:5432/' + name;
  for (const name of ['pfc_staging', 'pfc_staging_test']) {
    writeFileSync(file, 'DATABASE_URL=' + url(name) + '\nTEST_DATABASE_URL=not-used\n');
    let calls = 0;
    await startLinux(root, ['--env=' + file], {
      releasesDir: '',
      run: (args, options) => {
        calls++;
        assert.equal(options.env.SMOKE_MODE, undefined);
        assert.equal(
          options.env.DATABASE_URL,
          url(name).replace('127.0.0.1', 'host.docker.internal'),
        );
        assert.equal(options.env.TEST_DATABASE_URL, undefined);
        assert.ok(args.includes('DATABASE_URL'));
        assert.ok(args.includes('NODE_ENV=production'));
        assert.ok(!args.some((arg) => arg.includes('synthetic')));
      },
    });
    assert.equal(calls, 1);
  }
  for (const name of ['pfc', 'pfc_prod', 'pfc_test', 'pfc_dev_17', 'other']) {
    writeFileSync(file, 'DATABASE_URL=' + url(name) + '\n');
    await assert.rejects(
      startLinux(root, ['--env=' + file], {
        releasesDir: '',
        run: () => assert.fail('must not start Docker'),
      }),
    );
  }
});

test('SEO configuration uses only the explicit staging-test environment, not a feature flag', async (t) => {
  const { root } = fixture(t);
  assert.throws(() => parseStartOptions(['--seo-preview']));
  const path = join(root, 'runtime.env');
  for (const [db, origin] of [
    ['pfc_staging', 'https://pfc.example'],
    ['pfc_staging_test', 'https://live.example'],
  ]) {
    writeFileSync(
      path,
      'DATABASE_URL=postgresql://stage:synthetic@localhost/' +
        db +
        '\nSEO_PUBLIC_ORIGIN=' +
        origin +
        '\nSEO_INDEXABLE=true\n',
    );
    assert.throws(() => runtimeEnvironment(root, path), /reserved SEO preview/);
  }
  writeFileSync(
    path,
    'DATABASE_URL=postgresql://stage:synthetic@localhost/pfc_staging_test\nSEO_PUBLIC_ORIGIN=https://pfc.example\nSEO_INDEXABLE=true\n',
  );
  assert.equal(runtimeEnvironment(root, path).SEO_INDEXABLE, 'true');
  await startLinux(root, ['--env=' + path], {
    releasesDir: '',
    run: (args, options) => {
      assert.ok(args.includes('pfc.release.profile=explicit'));
      assert.equal(options.env.SMOKE_MODE, undefined);
      assert.equal(options.env.SEO_PUBLIC_ORIGIN, 'https://pfc.example');
      assert.equal(options.env.SEO_INDEXABLE, 'true');
    },
  });
});
