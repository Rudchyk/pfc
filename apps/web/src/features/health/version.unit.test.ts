import assert from 'node:assert/strict';
import { test } from 'node:test';
import { versionResponse } from './version.ts';

const revision = 'a'.repeat(40);
const release = '2026-12-06T00-00-00-000Z_aaaaaaaaaaaa';
const identity = { app: 'web', revision, release };

test('version exposes exactly the embedded identity, never extra values', async () => {
  const response = versionResponse(() => JSON.stringify({ ...identity, path: '/private' }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), identity);
});

test('missing, invalid and inconsistent identities fail closed', async () => {
  for (const read of [
    () => {
      throw new Error('/private');
    },
    () => 'invalid',
    () => JSON.stringify({ ...identity, app: 'runtime' }),
    () => JSON.stringify({ ...identity, revision: 'bad' }),
    () => JSON.stringify({ ...identity, release: release.replaceAll('a', 'b') }),
  ]) {
    const response = versionResponse(read);
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { status: 'unavailable' });
  }
});
