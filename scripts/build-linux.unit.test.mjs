import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  symlinkSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { buildLinux, parseBuildOptions } from './build-linux.mjs';

const revision = 'a'.repeat(40);
const now = () => new Date('2026-12-04T12:34:56.789Z');
const artifactName = 'web-standalone.tar.gz';

function fixture(
  t,
  {
    dirty = false,
    tracked = false,
    failure = false,
    empty = false,
    migration = false,
    astro = false,
  } = {},
) {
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
    if (migration)
      assert.deepEqual(args.slice(4, 10), [
        '--target',
        'db-toolkit-artifact',
        '--build-arg',
        'SOURCE_REVISION=' + revision,
        '--build-arg',
        'RELEASE_ID=2026-12-04T12-34-56-789Z_aaaaaaaaaaaa',
      ]);
    else if (astro)
      assert.deepEqual(args.slice(4, 18), [
        '--target',
        'static-artifact',
        '--build-arg',
        'APP_PACKAGE=@pfc/astro',
        '--build-arg',
        'APP_OUTPUT=apps/astro/dist',
        '--build-arg',
        'APP_ARTIFACT=astro-static.tar.gz',
        '--build-arg',
        'APP_NAME=astro',
        '--build-arg',
        'SOURCE_REVISION=' + revision,
        '--build-arg',
        'RELEASE_ID=2026-12-04T12-34-56-789Z_aaaaaaaaaaaa',
      ]);
    else
      assert.deepEqual(args.slice(4, 18), [
        '--build-arg',
        'APP_PACKAGE=@pfc/web',
        '--build-arg',
        'APP_OUTPUT=apps/web/.next/standalone',
        '--build-arg',
        'APP_ARTIFACT=web-standalone.tar.gz',
        '--build-arg',
        'APP_NAME=web',
        '--build-arg',
        'APP_ENTRYPOINT=apps/web/server.js',
        '--build-arg',
        'SOURCE_REVISION=' + revision,
        '--build-arg',
        'RELEASE_ID=2026-12-04T12-34-56-789Z_aaaaaaaaaaaa',
      ]);
    assert.equal(typeof options.stdio[0], 'number');
    const output = args[args.indexOf('--output') + 1];
    assert.ok(output.startsWith('type=local,'));
    const field = output.slice(11);
    const destination = (
      field.startsWith('"') ? field.slice(1, -1).replaceAll('""', '"') : field
    ).slice(5);
    writeFileSync(
      join(
        destination,
        migration ? 'db-toolkit.tar.gz' : astro ? 'astro-static.tar.gz' : artifactName,
      ),
      empty ? '' : payload,
    );
    if (failure) throw new Error('Docker build failed');
    return '';
  };
  return { root, calls, run, payload };
}

test('application selection defaults to web and rejects unregistered or malformed apps', async (t) => {
  assert.deepEqual(parseBuildOptions([]), { app: 'web' });
  assert.deepEqual(parseBuildOptions(['--app=web']), { app: 'web' });
  assert.deepEqual(parseBuildOptions(['--app=astro']), { app: 'astro' });
  for (const args of [
    ['--app=api'],
    ['--app=../web'],
    ['--app='],
    ['--app=__proto__'],
    ['--app=web', '--app=web'],
    ['--unknown=web'],
  ]) {
    assert.throws(() => parseBuildOptions(args));
  }
  const { root, calls, run } = fixture(t);
  await assert.rejects(
    buildLinux(root, { app: 'api', run, now, releasesDir: '' }),
    /Unsupported Linux release application/,
  );
  assert.deepEqual(calls, []);
  assert.deepEqual(readdirSync(root), []);
});

test('static build selects only Astro and publishes independent release metadata', async (t) => {
  const { root, run, payload } = fixture(t, { astro: true });
  const result = await buildLinux(root, { app: 'astro', run, now, releasesDir: '' });
  assert.equal(result, join(root, 'releases/astro', '2026-12-04T12-34-56-789Z_aaaaaaaaaaaa'));
  assert.equal(readFileSync(join(result, 'astro-static.tar.gz'), 'utf8'), payload);
  assert.equal(readFileSync(join(result, 'revision.txt'), 'utf8'), revision + '\n');
  assert.equal(
    readFileSync(join(result, 'astro-static.tar.gz.sha256'), 'utf8'),
    `${createHash('sha256').update(payload).digest('hex')}  astro-static.tar.gz\n`,
  );
  assert.deepEqual(readdirSync(join(root, 'releases')), ['astro']);
});

test('exports committed source and publishes revision and checksum with the archive', async (t) => {
  const { root, calls, run, payload } = fixture(t);
  const result = await buildLinux(root, { app: 'web', run, now, releasesDir: '' });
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
  await assert.rejects(buildLinux(root, { run, now, releasesDir: '' }), /already exists/);
  assert.equal(readFileSync(join(result, artifactName), 'utf8'), payload);
});

test('refuses uncommitted changes and tracked release storage before invoking Docker', async (t) => {
  for (const settings of [{ dirty: true }, { tracked: true }]) {
    const { root, calls, run } = fixture(t, settings);
    await assert.rejects(
      buildLinux(root, { run, now, releasesDir: '' }),
      /checkout changes|tracked files/,
    );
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
      buildLinux(root, { run, now, releasesDir: '' }),
      /Docker build failed|invalid Linux artifact/,
    );
    assert.deepEqual(readdirSync(web), ['previous']);
    assert.equal(readFileSync(join(web, 'previous', artifactName), 'utf8'), 'previous release');
  }
});

test('configurable release storage supports absolute and repository-relative external paths', async (t) => {
  for (const absolute of [true, false]) {
    const { root, run, payload } = fixture(t);
    const outside = mkdtempSync(join(tmpdir(), 'release storage, '));
    t.after(() => rmSync(outside, { recursive: true, force: true }));
    const storage = join(outside, 'nested', 'releases');
    const result = await buildLinux(root, {
      run,
      now,
      releasesDir: absolute ? storage : relative(root, storage),
    });
    assert.equal(
      result,
      join(realpathSync(storage), 'web', '2026-12-04T12-34-56-789Z_aaaaaaaaaaaa'),
    );
    assert.equal(readFileSync(join(result, artifactName), 'utf8'), payload);
  }
});

test('allows a subdirectory of default storage but rejects repository source paths before creation', async (t) => {
  const { root, calls, run } = fixture(t);
  await assert.rejects(
    buildLinux(root, { run, now, releasesDir: 'apps/new-output' }),
    /under releases/,
  );
  assert.ok(!calls.some((call) => call[0] === 'docker'));
  assert.deepEqual(readdirSync(root), []);
  const result = await buildLinux(root, { run, now, releasesDir: 'releases/custom' });
  assert.equal(result, resolve(root, 'releases/custom/web/2026-12-04T12-34-56-789Z_aaaaaaaaaaaa'));
});

test('rejects an external path redirected into repository source before creating directories', async (t) => {
  const { root, run, calls } = fixture(t);
  const outside = mkdtempSync(join(tmpdir(), 'release-alias-'));
  t.after(() => rmSync(outside, { recursive: true, force: true }));
  const source = join(root, 'source');
  mkdirSync(source);
  const alias = join(outside, 'alias');
  try {
    symlinkSync(source, alias, 'junction');
  } catch (error) {
    if (error.code === 'EPERM' || error.code === 'EACCES') {
      t.skip('Directory link unavailable on this host.');
      return;
    }
    throw error;
  }
  await assert.rejects(
    buildLinux(root, { run, now, releasesDir: join(alias, 'new') }),
    /under releases/,
  );
  assert.deepEqual(readdirSync(source), []);
  assert.ok(!calls.some((call) => call[0] === 'docker'));
});

test('migration build uses independent target and artifact storage', async (t) => {
  assert.deepEqual(parseBuildOptions(['--migration']), { migration: true });
  assert.throws(() => parseBuildOptions(['--migration', '--app=web']));
  assert.throws(() => parseBuildOptions(['--app=db-toolkit']));
  const { root, run, payload } = fixture(t, { migration: true });
  const result = await buildLinux(root, { migration: true, run, now, releasesDir: '' });
  assert.equal(result, join(root, 'releases/db-toolkit', '2026-12-04T12-34-56-789Z_aaaaaaaaaaaa'));
  assert.equal(readFileSync(join(result, 'db-toolkit.tar.gz'), 'utf8'), payload);
});
