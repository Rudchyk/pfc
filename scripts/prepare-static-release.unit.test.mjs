import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { prepareStaticRelease } from './prepare-static-release.mjs';
import { releaseApp } from './release-apps.mjs';

const app = releaseApp('astro');
const revision = 'a'.repeat(40);
const release = '2026-12-14T00-00-00-000Z_aaaaaaaaaaaa';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'static-release-test-'));
  const previous = process.cwd();
  t.after(() => {
    process.chdir(previous);
    rmSync(root, { recursive: true, force: true });
  });
  process.chdir(root);
  for (const file of app.requiredFiles) {
    const path = join(app.buildOutput, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, Buffer.from([0, 255, 1]));
  }
  const target = join(root, 'payload');
  const prepare = () => prepareStaticRelease(app.buildOutput, 'astro', revision, release, target);
  return { root, target, prepare };
}

test('copies the exact static bytes and keeps identity outside document root', (t) => {
  const { target, prepare } = fixture(t);
  prepare();
  assert.deepEqual(readdirSync(target).sort(), ['release.json', 'site']);
  assert.deepEqual(JSON.parse(readFileSync(join(target, 'release.json'), 'utf8')), {
    app: 'astro',
    revision,
    release,
  });
  for (const file of app.requiredFiles) {
    assert.deepEqual(
      readFileSync(join(target, 'site', file)),
      readFileSync(join(app.buildOutput, file)),
    );
  }
  assert.equal(existsSync(join(target, 'site/release.json')), false);
  assert.throws(prepare, /EEXIST/);
});

test('refuses the wrong app, output location or release identity before writing', (t) => {
  const { target } = fixture(t);
  for (const args of [
    ['apps/astro', 'astro', revision, release],
    [app.buildOutput, 'web', revision, release],
    [app.buildOutput, 'astro', 'b'.repeat(40), release],
    [app.buildOutput, 'astro', revision, 'invalid'],
  ]) {
    assert.throws(() => prepareStaticRelease(...args, target), /Invalid/);
    assert.equal(existsSync(target), false);
  }
});

test('refuses missing, empty and unexpected files without producing a payload', (t) => {
  const { target, prepare } = fixture(t);
  const path = join(app.buildOutput, '404.html');
  rmSync(path);
  assert.throws(prepare, /Missing required/);
  writeFileSync(path, '');
  assert.throws(prepare, /Unexpected or invalid/);
  writeFileSync(path, '404');
  for (const unknown of ['.env', 'release.json', 'package.json', 'server.js']) {
    const unexpected = join(app.buildOutput, unknown);
    writeFileSync(unexpected, 'synthetic');
    assert.throws(prepare, /Unexpected or invalid/);
    rmSync(unexpected);
  }
  mkdirSync(join(app.buildOutput, 'node_modules'));
  assert.throws(prepare, /Unexpected or invalid/);
  assert.equal(existsSync(target), false);
});

test('refuses links at the document root, file and nested-directory boundaries', (t) => {
  const { root, target, prepare } = fixture(t);
  const outside = join(root, 'outside');
  mkdirSync(outside);
  writeFileSync(join(outside, 'index.html'), 'external synthetic bytes');
  const nested = join(app.buildOutput, 'about');
  rmSync(nested, { recursive: true });
  try {
    symlinkSync(outside, nested, 'junction');
  } catch (error) {
    if (error.code === 'EPERM' || error.code === 'EACCES') {
      t.skip('Directory link unavailable on this host.');
      return;
    }
    throw error;
  }
  assert.throws(prepare, /Unexpected or invalid/);
  rmSync(nested);
  mkdirSync(nested);
  writeFileSync(join(nested, 'index.html'), 'about');
  const file = join(app.buildOutput, 'index.html');
  rmSync(file);
  try {
    symlinkSync(join(outside, 'index.html'), file, 'file');
  } catch (error) {
    if (error.code === 'EPERM' || error.code === 'EACCES') {
      t.skip('File link unavailable on this host.');
      return;
    }
    throw error;
  }
  assert.throws(prepare, /Unexpected or invalid/);
  rmSync(app.buildOutput, { recursive: true });
  symlinkSync(outside, app.buildOutput, 'junction');
  assert.throws(prepare, /Invalid static output directory/);
  assert.equal(existsSync(target), false);
});
