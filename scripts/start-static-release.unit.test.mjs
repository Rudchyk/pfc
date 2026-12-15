import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { requireLocalDocker } from './docker-local.mjs';
import { releaseApp } from './release-apps.mjs';
import { parseStartOptions, startLinux } from './start-linux.mjs';
import { staticNginxConfig } from './start-static-release.mjs';
import { findRuntime } from './release-runtime.mjs';
import { e2eLinux } from './e2e-linux.mjs';
import { auditLinux } from './lighthouse-linux.mjs';

const app = releaseApp('astro');
const revision = 'a'.repeat(40);
const name = '2026-12-14T15-23-45-222Z_aaaaaaaaaaaa';
const identity = JSON.stringify({ app: 'astro', revision, release: name }) + '\n';

function entries() {
  return [
    { name: './', type: '5' },
    { name: './site/', type: '5' },
    { name: './site/about/', type: '5' },
    { name: './release.json', data: identity },
    ...app.requiredFiles.map((file) => ({ name: './site/' + file, data: 'fixture: ' + file })),
  ];
}

function archive(entries, { broken = false } = {}) {
  const blocks = [];
  for (const entry of entries) {
    const data = Buffer.from(entry.data ?? '');
    const header = Buffer.alloc(512);
    header.write(entry.name, 0);
    header.write(data.length.toString(8).padStart(11, '0') + '\0', 124);
    header.fill(32, 148, 156);
    header.write(entry.type ?? '0', 156);
    if (entry.link) header.write(entry.link, 157);
    header.write('ustar  \0', 257);
    header.write(
      header
        .reduce((sum, byte) => sum + byte, 0)
        .toString(8)
        .padStart(6, '0') + '\0 ',
      148,
    );
    blocks.push(header, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(broken ? 512 : 1024));
  return gzipSync(Buffer.concat(blocks));
}

function fixture(t, bytes = archive(entries())) {
  const root = mkdtempSync(join(tmpdir(), 'static-runtime-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = join(root, 'releases', 'astro', name);
  mkdirSync(directory, { recursive: true });
  const digest = createHash('sha256').update(bytes).digest('hex');
  writeFileSync(join(directory, app.artifactName), bytes);
  writeFileSync(
    join(directory, app.artifactName + '.sha256'),
    digest + '  ' + app.artifactName + '\n',
  );
  writeFileSync(join(directory, 'revision.txt'), revision + '\n');
  return { root, directory, digest, bytes };
}

test('selects a separate port and refuses runtime environment files for Astro', () => {
  assert.deepEqual(parseStartOptions(['--app=astro']), { app: 'astro', port: 4323 });
  assert.deepEqual(parseStartOptions(['--app=astro', '--release=' + name, '--port=9999']), {
    app: 'astro',
    release: name,
    port: 9999,
  });
  assert.throws(
    () => parseStartOptions(['--app=astro', '--env=private.env']),
    /do not accept --env/,
  );
});

test('runs only a verified static payload read-only in nonroot loopback Nginx, then cleans it', async (t) => {
  const { root, directory, digest, bytes } = fixture(t);
  let payload;
  const checkRun = (args, options) => {
    assert.equal(options.cwd, root);
    assert.equal(args[args.indexOf('--publish') + 1], '127.0.0.1:4323:8080');
    assert.equal(args[args.indexOf('--user') + 1], '101:101');
    assert.ok(args.includes('--read-only'));
    assert.ok(args.includes('--cap-drop'));
    assert.ok(args.includes('--rm'));
    assert.ok(args.includes('nginx:1.30.9-alpine3.24'));
    assert.ok(args.includes('pfc.release.profile=static'));
    assert.ok(args.includes('pfc.release.sha256=' + digest));
    assert.ok(args.includes('pfc.release.revision=' + revision));
    assert.ok(!args.includes('--env'));
    assert.ok(!args.includes('node'));
    const mount = args[args.indexOf('--mount') + 1];
    assert.ok(mount.endsWith(',target=/release,readonly'));
    // CSV escaping is used for paths containing spaces or commas.
    const source = mount.slice('type=bind,'.length, -',target=/release,readonly'.length);
    payload = (source.startsWith('"') ? source.slice(1, -1).replaceAll('""', '"') : source).slice(
      'source='.length,
    );
    assert.deepEqual(readdirSync(payload).sort(), ['nginx.conf', 'release.json', 'site']);
    assert.equal(readFileSync(join(payload, 'release.json'), 'utf8'), identity);
    assert.equal(readFileSync(join(payload, 'nginx.conf'), 'utf8'), staticNginxConfig);
    assert.equal(existsSync(join(payload, 'site/release.json')), false);
    for (const file of app.requiredFiles)
      assert.equal(readFileSync(join(payload, 'site', file), 'utf8'), 'fixture: ' + file);
  };
  await startLinux(root, ['--app=astro'], {
    releasesDir: '',
    run: checkRun,
    assertDaemon: () => {},
  });
  assert.equal(existsSync(payload), false);
  assert.deepEqual(readFileSync(join(directory, app.artifactName)), bytes);
  await assert.rejects(
    startLinux(root, ['--app=astro'], {
      releasesDir: '',
      assertDaemon: () => {},
      run: (args, options) => {
        checkRun(args, options);
        throw new Error('nginx stopped');
      },
    }),
    /nginx stopped/,
  );
  assert.equal(existsSync(payload), false);
});

test('refuses a remote Docker daemon before invocation', async (t) => {
  const { root } = fixture(t);
  await assert.rejects(
    startLinux(root, ['--app=astro'], {
      releasesDir: '',
      assertDaemon: () => requireLocalDocker(() => 'ssh://remote', {}),
      run: () => assert.fail('must not invoke Docker'),
    }),
    /local Docker daemon/,
  );
});

test('refuses a wrong embedded identity, extra, missing, duplicate, traversal and link members', async (t) => {
  const cases = [
    entries().map((entry) =>
      entry.name === './release.json'
        ? { ...entry, data: identity.replace('astro', 'web') }
        : entry,
    ),
    [...entries(), { name: './site/.env', data: 'synthetic' }],
    entries().filter((entry) => entry.name !== './site/404.html'),
    [...entries(), { name: './site/index.html', data: 'duplicate' }],
    [...entries(), { name: './site/../../outside', data: 'traversal' }],
    [...entries(), { name: '/site/favicon.svg', data: 'absolute' }],
    entries().map((entry) =>
      entry.name === './site/favicon.svg'
        ? { name: entry.name, type: '2', link: '/etc/passwd' }
        : entry,
    ),
    entries().map((entry) =>
      entry.name === './site/favicon.svg'
        ? { name: entry.name, type: '1', link: './site/index.html' }
        : entry,
    ),
    [...entries(), { name: './PaxHeaders/redirect', type: 'x', data: 'path=outside' }],
  ];
  for (const invalid of cases) {
    const { root } = fixture(t, archive(invalid));
    await assert.rejects(
      startLinux(root, ['--app=astro'], {
        releasesDir: '',
        run: () => assert.fail('must not invoke Docker'),
      }),
      /Invalid static release archive/,
    );
  }
});

test('refuses damaged archive or sidecar, including syntactically incomplete tar with a valid SHA', async (t) => {
  for (const bytes of [Buffer.from('invalid gzip'), archive(entries(), { broken: true })]) {
    const { root } = fixture(t, bytes);
    await assert.rejects(
      startLinux(root, ['--app=astro'], {
        releasesDir: '',
        run: () => assert.fail('must not invoke Docker'),
      }),
      /Invalid static release archive/,
    );
  }
  const { root, directory } = fixture(t);
  writeFileSync(join(directory, app.artifactName + '.sha256'), 'wrong');
  await assert.rejects(
    startLinux(root, ['--app=astro'], {
      releasesDir: '',
      run: () => assert.fail('must not invoke Docker'),
    }),
    /checksum mismatch/,
  );
});

const staticArgs = ['--app=astro', '--release=' + name];
const staticUrl = 'http://127.0.0.1:4323';

function runtimeFixture(digest) {
  return { id: 'b'.repeat(64), name, revision, digest };
}

function staticResponse(url, { redirect, method }) {
  assert.equal(new URL(url).origin, staticUrl);
  assert.equal(redirect, 'manual');
  const path = new URL(url).pathname;
  const data = {
    '/': ['index.html', 'text/html'],
    '/about/': ['about/index.html', 'text/html'],
    '/favicon.svg': ['favicon.svg', 'image/svg+xml'],
    '/apple-touch-icon.png': ['apple-touch-icon.png', 'image/png'],
    '/robots.txt': ['robots.txt', 'text/plain'],
  };
  const status = method === 'POST' ? 405 : path === '/about' ? 301 : data[path] ? 200 : 404;
  const [file, type] = data[path] ?? ['404.html', 'text/html'];
  const body = 'fixture: ' + file;
  return new Response(body, {
    status,
    headers: {
      'Content-Type': type,
      'Content-Length': String(Buffer.byteLength(body)),
      'X-Robots-Tag': 'noindex, nofollow',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...(status === 301 ? { Location: '/about/' } : {}),
    },
  });
}

test('static Docker verification selects port 8080 and static profile only', () => {
  const options = parseStartOptions(staticArgs);
  const { id, digest } = runtimeFixture('c'.repeat(64));
  const metadata = {
    app: 'astro',
    name,
    revision,
    sha256: digest,
    profile: 'static',
    running: true,
    port: '4323',
    ports: { '8080/tcp': [{ HostIp: '127.0.0.1', HostPort: '4323' }] },
    mounts: [{ Type: 'bind', Destination: '/release', RW: false }],
  };
  const run =
    (overrides = {}) =>
    (args) => {
      if (args[0] === 'context') return 'unix:///var/run/docker.sock';
      if (args[0] === 'ps') return id;
      assert.ok(!args.join(' ').includes('.Config.Env'));
      return JSON.stringify({ ...metadata, ...overrides });
    };
  assert.deepEqual(findRuntime(options, run(), {}), runtimeFixture(digest));
  for (const invalid of [
    { app: 'web' },
    { profile: 'smoke' },
    { ports: { '3000/tcp': metadata.ports['8080/tcp'] } },
    { ports: { '8080/tcp': [{ HostIp: '0.0.0.0', HostPort: '4323' }] } },
    { mounts: [{ Type: 'bind', Destination: '/release', RW: true }] },
  ])
    assert.throws(() => findRuntime(options, run(invalid), {}));
});

test('Astro E2E verifies actual archive bytes in both profiles without database or env access', async (t) => {
  const { root, digest } = fixture(t);
  const runtime = runtimeFixture(digest);
  const calls = [];
  const dependencies = {
    releasesDir: '',
    runtime: () => runtime,
    staticFetch: staticResponse,
    loadRuntime: () => assert.fail('no runtime env'),
    compareEnvironment: () => assert.fail('no runtime env'),
    databaseRun: () => assert.fail('no database'),
    browser: (ctx) => {
      assert.equal(ctx.app, 'astro');
      assert.equal(ctx.url, staticUrl);
      assert.equal(ctx.marker, undefined);
      calls.push(ctx.profile);
    },
  };
  const summary = await e2eLinux(root, ['--app=astro'], dependencies);
  assert.deepEqual(calls, ['desktop', 'mobile']);
  assert.equal(summary.status, 'PASS');
  assert.equal(summary.release, name);
  for (const [pattern, staticFetch] of [
    [
      /archive bytes mismatch/,
      (url, options) => {
        const response = staticResponse(url, options);
        if (url !== staticUrl + '/') return response;
        return new Response('different!'.padEnd('fixture: index.html'.length), {
          headers: response.headers,
        });
      },
    ],
    [
      /HTTP contract mismatch/,
      (url, options) => {
        const response = staticResponse(url, options);
        if (url === staticUrl + '/') response.headers.delete('x-robots-tag');
        return response;
      },
    ],
    [
      /HTTP contract mismatch/,
      (url, options) =>
        url.endsWith('/about') ? new Response(null, { status: 302 }) : staticResponse(url, options),
    ],
  ]) {
    await assert.rejects(
      e2eLinux(root, staticArgs, {
        ...dependencies,
        staticFetch,
        browser: () => assert.fail('must not launch'),
      }),
      pattern,
    );
  }
  let checks = 0;
  await assert.rejects(
    e2eLinux(root, staticArgs, {
      ...dependencies,
      runtime: () => (++checks === 1 ? runtime : { ...runtime, id: 'd'.repeat(64) }),
      browser: () => assert.fail('must not launch'),
    }),
    /changed during verification/,
  );
  const failed = [];
  await assert.rejects(
    e2eLinux(root, staticArgs, {
      ...dependencies,
      browser: ({ profile }) => {
        failed.push(profile);
        throw new Error('browser failed');
      },
    }),
    /browser failed/,
  );
  assert.deepEqual(failed, ['desktop']);
});

function staticAuditReport(target, profile, crawlable = 0) {
  return {
    requestedUrl: target,
    finalDisplayedUrl: target,
    configSettings: { formFactor: profile },
    categories: {
      performance: { score: 1 },
      accessibility: { score: 1 },
      seo: { score: 0.65 },
    },
    audits: {
      'http-status-code': { score: 1 },
      'is-crawlable': { score: crawlable },
      'largest-contentful-paint': { numericValue: 627 },
      'total-blocking-time': { numericValue: 0 },
      'cumulative-layout-shift': { numericValue: 0 },
      'resource-summary': {
        details: {
          items: [
            { resourceType: 'script', transferSize: 0 },
            { resourceType: 'stylesheet', transferSize: 0 },
            { resourceType: 'total', transferSize: 5000 },
          ],
        },
      },
    },
  };
}

test('Astro Lighthouse checks all 12 runs with the independent approved policy and noindex', async (t) => {
  const { root, digest } = fixture(t);
  let calls = 0;
  const dependencies = {
    releasesDir: '',
    runtime: () => runtimeFixture(digest),
    staticFetch: staticResponse,
    preflight: () => assert.fail('use archive HTTP verification'),
    loadRuntime: () => assert.fail('no runtime env'),
    compareEnvironment: () => assert.fail('no runtime env'),
    gather: (target, profile) => {
      calls++;
      return staticAuditReport(target, profile);
    },
  };
  const result = await auditLinux(root, staticArgs, dependencies);
  assert.equal(calls, 12);
  assert.equal(result.status, 'PASS');
  assert.equal(result.policy.mode, 'enforced');
  assert.deepEqual(
    result.results.map((r) => r.route),
    ['/', '/', '/about/', '/about/'],
  );
  assert.equal(result.results[0].metrics.performance.median, 100);
  assert.equal(result.results[0].transfers.script.median, 0);
  assert.equal(result.results[0].transfers.total.median, 5000);
  assert.equal(result.results[0].transfers.total.limit, 8192);
  const overBudget = await auditLinux(root, staticArgs, {
    ...dependencies,
    gather: (url, profile) => {
      const report = staticAuditReport(url, profile);
      report.audits['resource-summary'].details.items.find(
        (item) => item.resourceType === 'script',
      ).transferSize = 1;
      return report;
    },
  });
  assert.equal(overBudget.status, 'FAIL');
  assert.ok(overBudget.results.every((result) => result.transfers.script.status === 'FAIL'));
  const failure = await auditLinux(root, staticArgs, {
    ...dependencies,
    gather: (url, profile) => staticAuditReport(url, profile, 1),
  });
  assert.equal(failure.status, 'FAIL');
  await assert.rejects(
    auditLinux(root, staticArgs, {
      ...dependencies,
      runtime: () => ({ ...runtimeFixture(digest), digest: 'f'.repeat(64) }),
      gather: () => assert.fail('must not audit'),
    }),
    /does not match/,
  );
});
