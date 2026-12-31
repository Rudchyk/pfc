import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { releaseApp } from './release-apps.mjs';
import { verifyRelease } from './start-linux.mjs';
import { readStaticArchive } from './start-static-release.mjs';

const routes = [
  ['/', 'index.html', 'text/html'],
  ['/about/', 'about/index.html', 'text/html'],
  ['/favicon.svg', 'favicon.svg', 'image/svg+xml'],
  ['/apple-touch-icon.png', 'apple-touch-icon.png', 'image/png'],
  ['/robots.txt', 'robots.txt', 'text/plain'],
];

export async function assertStaticHttp(url, files, request = fetch) {
  const check = async (path, status, file, type, method = 'GET') => {
    const response = await request(url + path, {
      redirect: 'manual',
      signal: AbortSignal.timeout(10000),
      method,
    });
    try {
      const headers = response.headers;
      if (
        response.status !== status ||
        headers.get('x-robots-tag') !== 'noindex, nofollow' ||
        headers.get('cache-control') !== 'no-store' ||
        headers.get('x-content-type-options') !== 'nosniff' ||
        (type && headers.get('content-type')?.split(';')[0] !== type) ||
        (status === 301 && headers.get('location') !== '/about/')
      )
        throw new Error(
          'Static HTTP contract mismatch: ' +
            method +
            ' ' +
            path +
            ' (expected ' +
            status +
            ', got ' +
            response.status +
            ').',
        );
      if (file) {
        const expected = files.get('site/' + file);
        if (!expected || Number(headers.get('content-length')) !== expected.length)
          throw new Error('Static HTTP content length mismatch: ' + path);
        const bytes = Buffer.from(await response.arrayBuffer());
        if (!bytes.equals(expected)) throw new Error('Static HTTP archive bytes mismatch: ' + path);
      }
    } finally {
      if (!response.bodyUsed) await response.body?.cancel();
    }
  };
  for (const [path, file, type] of routes) await check(path, 200, file, type);
  await check('/about', 301);
  for (const path of ['/missing-page/', '/release.json', '/nginx.conf', '/.env', '/404.html'])
    await check(path, 404, '404.html', 'text/html');
  await check('/', 405, undefined, undefined, 'POST');
}

// The same running container and exact archived HTTP bytes must be observed
// before and after browser/audit work. Never select a newer local artifact.
export async function verifiedStaticTarget(root, options, { releasesDir, runtime, request }) {
  const app = releaseApp(options.app);
  if (app.kind !== 'static' || options.env !== undefined)
    throw new Error('Expected DB-free static runtime.');
  const container = runtime(options);
  const name = options.release ?? container.name;
  const release = await verifyRelease(root, name, releasesDir, app.name);
  if (
    container.name !== name ||
    container.revision !== release.revision ||
    container.digest !== release.digest
  )
    throw new Error('Running static runtime does not match the verified release.');
  const files = readStaticArchive(
    join(release.directory, app.artifactName),
    app,
    release.revision,
    name,
    release.digest,
  );
  options.release = name;
  const url = 'http://127.0.0.1:' + options.port;
  const check = async () => {
    if (!isDeepStrictEqual(runtime(options), container))
      throw new Error('Running static release changed during verification.');
    await assertStaticHttp(url, files, request);
    if (!isDeepStrictEqual(runtime(options), container))
      throw new Error('Running static release changed during verification.');
  };
  return { container, url, check };
}
