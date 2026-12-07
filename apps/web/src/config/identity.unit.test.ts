import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { webIdentity } from './identity.ts';

const asset = (name: string) => readFileSync(new URL('../../public/' + name, import.meta.url));

test('web identity declares SVG, compatibility favicon and Apple touch icon independently of PWA', () => {
  assert.deepEqual(webIdentity.icons, {
    icon: [
      { url: '/favicon.ico', type: 'image/x-icon', sizes: '16x16 32x32 48x48' },
      { url: '/mark.svg', type: 'image/svg+xml', sizes: 'any' },
    ],
    apple: { url: '/apple-touch-icon.png', type: 'image/png', sizes: '180x180' },
  });
  assert.equal(webIdentity.manifest, undefined);
});

test('the SVG source has a square scalable viewBox', () => {
  const svg = asset('mark.svg').toString('utf8');
  assert.match(svg, /<svg\b[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(svg, /viewBox="0 0 64 64"/);
  assert.match(svg, /<path\b/);
});

test('favicon.ico contains real 16, 32 and 48 pixel frames with valid data offsets', () => {
  const ico = asset('favicon.ico');
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1);
  assert.equal(ico.readUInt16LE(4), 3);
  const sizes: number[] = [];
  for (let i = 0; i < 3; i++) {
    const entry = 6 + i * 16;
    const width = ico[entry];
    const height = ico[entry + 1];
    const length = ico.readUInt32LE(entry + 8);
    const offset = ico.readUInt32LE(entry + 12);
    assert.equal(width, height);
    assert.ok(length > 0 && offset >= 54 && offset + length <= ico.length);
    // Bitmap-format ICO stores a DIB whose height includes the transparency mask.
    assert.equal(ico.readUInt32LE(offset), 40);
    assert.equal(ico.readInt32LE(offset + 4), width);
    assert.equal(ico.readInt32LE(offset + 8), height * 2);
    sizes.push(width);
  }
  assert.deepEqual(
    sizes.sort((a, b) => a - b),
    [16, 32, 48],
  );
});

test('Apple touch icon is a real 180 by 180 PNG', () => {
  const png = asset('apple-touch-icon.png');
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(png.toString('ascii', 12, 16), 'IHDR');
  assert.equal(png.readUInt32BE(16), 180);
  assert.equal(png.readUInt32BE(20), 180);
});
