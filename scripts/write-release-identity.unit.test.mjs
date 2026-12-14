import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { writeReleaseIdentity } from './write-release-identity.mjs';

test('packages immutable identity alongside the selected entrypoint', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'release-identity-'));
  const previous = process.cwd();
  t.after(() => {
    process.chdir(previous);
    rmSync(root, { recursive: true, force: true });
  });
  process.chdir(root);
  const output = 'apps/web/.next/standalone';
  const entrypoint = 'apps/web/server.js';
  mkdirSync(join(output, 'apps/web'), { recursive: true });
  writeFileSync(join(output, entrypoint), '');
  const revision = 'a'.repeat(40);
  const release = '2026-12-06T00-00-00-000Z_aaaaaaaaaaaa';
  assert.throws(() => writeReleaseIdentity(output, entrypoint, 'web', revision, 'invalid'));
  writeReleaseIdentity(output, entrypoint, 'web', revision, release);
  assert.deepEqual(JSON.parse(readFileSync(join(output, 'apps/web/release.json'), 'utf8')), {
    app: 'web',
    revision,
    release,
  });
  assert.throws(() => writeReleaseIdentity(output, entrypoint, 'web', revision, release));
});
