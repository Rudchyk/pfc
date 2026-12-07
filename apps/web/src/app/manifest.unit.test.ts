import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import manifest from './manifest.ts';

test('PWA extends the web identity with ordinary and maskable PNG icons and real dimensions', () => {
  const result = manifest();
  assert.equal(result.id, '/');
  assert.equal(result.start_url, '/');
  assert.equal(result.scope, '/');
  assert.equal(result.display, 'standalone');
  assert.deepEqual(result.icons, [
    { src: '/pwa/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/pwa/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/pwa/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ]);
  for (const icon of result.icons!) {
    const png = readFileSync(new URL('../../public' + icon.src, import.meta.url));
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(png.toString('ascii', 12, 16), 'IHDR');
    assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, icon.sizes);
  }
});
