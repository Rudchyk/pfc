import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  aboutPage,
  findTopic,
  noIndex,
  publicMetadata,
  publicOrigin,
  publicPages,
  robotsRules,
  serializeJsonLd,
  sitemapEntries,
  structuredData,
  topics,
} from './policy.ts';

const preview = { SEO_INDEXABLE: 'true', SEO_PUBLIC_ORIGIN: 'https://pfc.example' };

test('SEO is opt-in and fails closed for missing or unsafe origins', () => {
  for (const env of [
    {},
    { SEO_PUBLIC_ORIGIN: preview.SEO_PUBLIC_ORIGIN },
    { ...preview, SEO_INDEXABLE: 'TRUE' },
    { ...preview, SEO_INDEXABLE: 'false' },
    ...[
      '',
      'http://pfc.example',
      'https://pfc.example/path',
      'https://pfc.example?x=1',
      'https://pfc.example#',
      'https://u:p@pfc.example',
      'https://pfc.example:8443',
      'https://localhost',
      'https://127.0.0.1',
      'https://[::1]',
      'https://pfc.local',
      'https://local.internal',
      'https://pfc.example.',
      'https://-pfc.example',
      'https://pfc..example',
      'https://pfc.example\\@evil.example',
      ' https://pfc.example',
      'https://pfc.example\n',
    ].map((SEO_PUBLIC_ORIGIN) => ({ ...preview, SEO_PUBLIC_ORIGIN })),
  ]) {
    assert.equal(publicOrigin(env), null);
    assert.deepEqual(publicMetadata(aboutPage, env).robots, noIndex);
    assert.equal(publicMetadata(aboutPage, env).alternates, undefined);
    assert.equal(structuredData(aboutPage, env), null);
    assert.deepEqual(sitemapEntries(env), []);
    assert.equal(robotsRules(env).sitemap, undefined);
    assert.deepEqual(robotsRules(env).rules, { userAgent: '*', allow: '/' });
  }
  assert.equal(
    publicOrigin({ ...preview, SEO_PUBLIC_ORIGIN: 'https://PFC.Example/' }),
    'https://pfc.example',
  );
});

test('one allowlist produces canonical, social metadata, JSON-LD and sitemap with no demo or TODO', () => {
  assert.deepEqual(sitemapEntries(preview), [
    { url: 'https://pfc.example/about' },
    { url: 'https://pfc.example/about/foundation' },
  ]);
  assert.equal(robotsRules(preview).sitemap, 'https://pfc.example/sitemap.xml');
  for (const page of publicPages) {
    const url = 'https://pfc.example' + page.path;
    const metadata = publicMetadata(page, preview);
    assert.deepEqual(metadata.robots, { index: true, follow: true });
    assert.equal(metadata.alternates?.canonical, url);
    assert.equal(metadata.title, page.title);
    assert.equal(metadata.description, page.description);
    assert.equal(metadata.openGraph?.title, page.title);
    assert.ok(metadata.openGraph && 'url' in metadata.openGraph && metadata.openGraph.url === url);
    assert.ok(
      metadata.twitter &&
        'card' in metadata.twitter &&
        metadata.twitter.card === 'summary_large_image',
    );
    const data = structuredData(page, preview);
    assert.equal(data?.['@type'], 'WebPage');
    assert.equal(data?.url, url);
    assert.equal(data?.name, page.title);
    assert.equal(data?.description, page.description);
    assert.equal(data?.isPartOf['@type'], 'WebSite');
  }
  assert.equal(findTopic('foundation'), topics.foundation);
  for (const slug of ['constructor', '__proto__', 'unknown', '../demo', 'FOUNDATION'])
    assert.equal(findTopic(slug), undefined);
});

test('JSON-LD script serialization round-trips hostile markup without allowing HTML injection', () => {
  const value = { name: '</script><script>alert("x")</script>&\u2028\u2029', nested: ['<img/>'] };
  const result = serializeJsonLd(value);
  assert.doesNotMatch(result, /[<>&\u2028\u2029]/);
  assert.deepEqual(JSON.parse(result), value);
});

test('social preview is a real 1200 x 630 PNG independent of the PWA manifest', () => {
  const bytes = readFileSync(new URL('../../../public/seo/social-card.png', import.meta.url));
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(bytes.readUInt32BE(16), 1200);
  assert.equal(bytes.readUInt32BE(20), 630);
});
