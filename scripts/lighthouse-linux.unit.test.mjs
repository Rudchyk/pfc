import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { assertRuntimeEnvironment } from './release-runtime.mjs';
import { astroPolicy, transferBudgets } from './lighthouse-policy.mjs';
import {
  auditLinux,
  findRuntime,
  parseAuditOptions,
  readMeasurement,
  summarize,
  summarizeStatic,
  summarizeSeo,
} from './lighthouse-linux.mjs';

const revision = 'a'.repeat(40);
const release = '2026-12-05T12-00-00-000Z_aaaaaaaaaaaa';
const args = ['--release=' + release, '--port=9999'];
const id = 'b'.repeat(64);
const digest = createHash('sha256').update('synthetic archive').digest('hex');
const url = 'http://127.0.0.1:9999/';
const container = { id, name: release, revision, digest };
const valid = {
  app: 'web',
  revision,
  sha256: digest,
  name: release,
  running: true,
  profile: 'smoke',
  port: '9999',
  ports: { '3000/tcp': [{ HostIp: '127.0.0.1', HostPort: '9999' }] },
  mounts: [{ Type: 'bind', Destination: '/release', RW: false }],
};

function report(target = url, profile = 'mobile', performance = 0.92, accessibility = 0.98) {
  return {
    requestedUrl: target,
    finalDisplayedUrl: target,
    configSettings: { formFactor: profile },
    categories: {
      performance: { score: performance },
      accessibility: { score: accessibility },
      seo: { score: 0.91 },
    },
    audits: {
      'http-status-code': { score: 1 },
      'is-crawlable': { score: 0 },
      'largest-contentful-paint': { numericValue: 2400 },
      'total-blocking-time': { numericValue: 150 },
      'cumulative-layout-shift': { numericValue: 0.05 },
      'resource-summary': {
        details: {
          items: ['script', 'stylesheet', 'total'].map((resourceType) => ({
            resourceType,
            transferSize: 1024,
          })),
        },
      },
    },
  };
}

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'pfc-lighthouse-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'releases', 'web', release);
  mkdirSync(dir, { recursive: true });
  const payload = 'synthetic archive';
  const archive = 'web-standalone.tar.gz';
  writeFileSync(join(dir, archive), payload);
  writeFileSync(
    join(dir, archive + '.sha256'),
    createHash('sha256').update(payload).digest('hex') + '  ' + archive + '\n',
  );
  writeFileSync(join(dir, 'revision.txt'), revision + '\n');
  return root;
}

test('accepts optional release and accepts explicit env and refuses arbitrary URLs and unsupported options', () => {
  assert.deepEqual(parseAuditOptions(args), { app: 'web', release, port: 9999 });
  assert.deepEqual(parseAuditOptions([]), { app: 'web', port: 3017 });
  assert.deepEqual(parseAuditOptions(['--port=9999']), { app: 'web', port: 9999 });
  assert.equal(parseAuditOptions(['--env=runtime.env']).env, 'runtime.env');
  for (const invalid of [
    [...args, '--seo-preview'],
    [...args, '--url=https://example.org'],
    [...args, '--app=api'],
    ['--app=astro', '--env=private.env'],
    [...args, '--port=9999'],
    ['--release=../foo'],
  ])
    assert.throws(() => parseAuditOptions(invalid));
});

test('verifies one running DB-free container through non-secret Docker metadata', () => {
  const options = parseAuditOptions(args);
  const run =
    (overrides = {}, ids = id) =>
    (command) => {
      if (command[0] === 'context') return 'unix:///var/run/docker.sock';
      if (command[0] === 'ps') return ids;
      assert.equal(command.at(-1), id);
      assert.ok(!command.join(' ').includes('.Config.Env'));
      return JSON.stringify({ ...valid, ...overrides });
    };
  assert.deepEqual(findRuntime(options, run(), {}), container);
  assert.deepEqual(findRuntime(parseAuditOptions(['--port=9999']), run(), {}), container);
  assert.throws(
    () =>
      findRuntime(options, () => assert.fail('must not contact remote'), {
        DOCKER_HOST: 'ssh://remote',
      }),
    /local Docker/,
  );
  assert.throws(() => findRuntime(options, () => 'tcp://remote:2376', {}), /local Docker/);
  for (const bad of [
    { profile: 'explicit' },
    { revision: 'invalid' },
    { sha256: 'invalid' },
    { name: 'other' },
    { port: '3017' },
    { running: false },
    { ports: {} },
    { ports: { '3000/tcp': [{ HostIp: '0.0.0.0', HostPort: '9999' }] } },
    { mounts: [{ Type: 'bind', Destination: '/release', RW: true }] },
  ])
    assert.throws(() => findRuntime(options, run(bad), {}));
  assert.throws(() =>
    findRuntime(parseAuditOptions(['--port=9999']), run({ name: '../escape' }), {}),
  );
  for (const ids of ['', 'short', id + '\n' + 'c'.repeat(64)])
    assert.throws(() => findRuntime(options, run({}, ids), {}));
});

test('rejects failed, redirected, malformed or wrong-profile reports', () => {
  assert.equal(readMeasurement(report(), url, 'mobile').performance, 92);
  for (const bad of [
    { requestedUrl: url + 'other' },
    { finalDisplayedUrl: url + 'other' },
    { runtimeError: { code: 'FAILED_DOCUMENT_REQUEST' } },
    { configSettings: { formFactor: 'desktop' } },
    { categories: {} },
    { audits: {} },
    { categories: { performance: { score: null }, accessibility: { score: 1 } } },
  ])
    assert.throws(() => readMeasurement({ ...report(), ...bad }, url, 'mobile'));
});

test('uses median of three and enforces score boundaries without gating diagnostic vitals', () => {
  const measurement = (p, a, lcp = 2400) => ({
    performance: p,
    accessibility: a,
    seo: 90,
    crawlable: 0,
    'largest-contentful-paint': lcp,
    'total-blocking-time': 200,
    'cumulative-layout-shift': 0.1,
    'script-transfer-bytes': 1024,
    'stylesheet-transfer-bytes': 512,
    'total-transfer-bytes': 2048,
  });
  assert.equal(
    summarize([measurement(90, 95), measurement(90, 95), measurement(5, 5)], '/').status,
    'PASS',
  );
  assert.equal(summarize(Array(3).fill(measurement(80, 90)), '/').status, 'WARN');
  assert.equal(summarize(Array(3).fill(measurement(79, 99)), '/').status, 'FAIL');
  assert.equal(summarize(Array(3).fill(measurement(99, 89)), '/').status, 'FAIL');
  assert.equal(summarize(Array(3).fill(measurement(90, 95, 2501)), '/').status, 'WARN');
  assert.throws(() => summarize([measurement(100, 100)], '/'));
  assert.equal(summarize(Array(3).fill(measurement(90, 95)), '/').transfers.total.median, 2048);
});

test('enforces each route transfer budget at the exact byte boundary with median aggregation', () => {
  for (const [route, limits] of Object.entries(transferBudgets)) {
    const measurement = readMeasurement(report(), url, 'mobile');
    for (const [type, limit] of Object.entries(limits)) {
      measurement[type + '-transfer-bytes'] = limit;
    }
    const result = summarize(Array(3).fill(measurement), route);
    assert.equal(result.status, 'PASS');
    for (const [type, limit] of Object.entries(limits)) {
      const key = type + '-transfer-bytes';
      const over = { ...measurement, [key]: limit + 1 };
      assert.equal(summarize([measurement, measurement, over], route).status, 'PASS');
      const failure = summarize([measurement, over, over], route);
      assert.equal(failure.status, 'FAIL');
      assert.deepEqual(failure.transfers[type], {
        median: limit + 1,
        limit,
        status: 'FAIL',
        values: [limit, limit + 1, limit + 1],
      });
      assert.throws(() => summarize(Array(3).fill({ ...measurement, [key]: -1 }), route));
      assert.throws(() => summarize(Array(3).fill({ ...measurement, [key]: undefined }), route));
    }
    assert.throws(() => summarize(Array(3).fill(measurement), '/unknown'), /Missing route/);
  }
  const regression = {
    ...readMeasurement(report(), url, 'mobile'),
    'script-transfer-bytes': 290 * 1024,
  };
  assert.equal(summarize(Array(3).fill(regression), '/').status, 'PASS');
  assert.equal(summarize(Array(3).fill(regression), '/demo').status, 'FAIL');
});

test('runs all 18 audits sequentially, preserves each route/profile and writes a failing summary', async (t) => {
  const root = fixture(t);
  let calls = 0;
  // A newer directory must not redirect an audit of an older running container.
  mkdirSync(join(root, 'releases', 'web', '2026-12-05T13-00-00-000Z_cccccccccccc'));
  const summary = await auditLinux(root, ['--port=9999'], {
    runtime: () => container,
    preflight: async () => {},
    gather: (target, profile, base) => {
      calls++;
      writeFileSync(base + '.report.html', 'synthetic');
      writeFileSync(base + '.report.json', '{}');
      const result = report(target, profile);
      if (target.endsWith('/theme'))
        result.audits['resource-summary'].details.items.find(
          (item) => item.resourceType === 'script',
        ).transferSize = 276 * 1024;
      return result;
    },
  });
  assert.equal(calls, 18);
  assert.equal(summary.results.length, 6);
  assert.equal(summary.status, 'FAIL');
  assert.deepEqual(
    summary.results.map((r) => r.status),
    ['PASS', 'PASS', 'PASS', 'PASS', 'FAIL', 'FAIL'],
  );
  assert.equal(summary.results[4].metrics.performance.status, 'PASS');
  assert.equal(summary.results[4].transfers.script.status, 'FAIL');
  assert.deepEqual(summary.policy.transferBudgets, transferBudgets);
  assert.equal(summary.release, release);
  const directory = join(
    root,
    'tmp',
    'lighthouse',
    readdirSync(join(root, 'tmp', 'lighthouse'))[0],
  );
  assert.equal(readdirSync(directory).length, 37);
  assert.equal(JSON.parse(readFileSync(join(directory, 'summary.json'))).revision, revision);
});

test('missing runtime or switched container prevents further audit requests', async (t) => {
  const root = fixture(t);
  await assert.rejects(
    auditLinux(root, args, {
      runtime: () => {
        throw new Error('unavailable');
      },
      preflight: () => assert.fail('must not fetch'),
      gather: () => assert.fail('must not audit'),
    }),
    /unavailable/,
  );
  let checks = 0;
  await assert.rejects(
    auditLinux(root, args, {
      runtime: () => (++checks === 1 ? container : { ...container, id: 'c'.repeat(64) }),
      preflight: () => assert.fail('must not fetch'),
      gather: () => assert.fail('must not audit'),
    }),
    /changed during audit/,
  );
});

test('discovered runtime must match verified archive, revision, and any explicit release assertion', async (t) => {
  const root = fixture(t);
  for (const override of [
    { revision: 'c'.repeat(40) },
    { digest: 'f'.repeat(64) },
    { name: '2026-12-05T13-00-00-000Z_cccccccccccc' },
  ]) {
    await assert.rejects(
      auditLinux(root, args, {
        runtime: () => ({ ...container, ...override }),
        preflight: () => assert.fail('must not fetch'),
        gather: () => assert.fail('must not audit'),
      }),
      /does not match/,
    );
  }
  await assert.rejects(
    auditLinux(root, ['--port=9999'], {
      runtime: () => ({ ...container, name: '../escape' }),
      preflight: () => assert.fail('must not fetch'),
      gather: () => assert.fail('must not audit'),
    }),
    /Invalid release directory name/,
  );
});

test('SEO threshold gates only indexable routes; every crawlability mismatch fails', () => {
  const sample = (seo, crawlable) => ({ seo, crawlable });
  assert.equal(summarizeSeo(Array(3).fill(sample(20, 0)), false).status, 'PASS');
  assert.equal(
    summarizeSeo([sample(100, 0), sample(100, 1), sample(100, 0)], false).status,
    'FAIL',
  );
  assert.equal(summarizeSeo(Array(3).fill(sample(95, 1)), true).status, 'PASS');
  assert.equal(summarizeSeo(Array(3).fill(sample(94, 1)), true).status, 'WARN');
  assert.equal(summarizeSeo(Array(3).fill(sample(89, 1)), true).status, 'FAIL');
  assert.equal(summarizeSeo(Array(3).fill(sample(100, 0)), true).status, 'FAIL');
});

const stagingTestUrl = 'postgresql://qa:synthetic@host.docker.internal/pfc_staging_test';

test('explicit environment audits only public routes with the configured indexability', async (t) => {
  const root = fixture(t);
  for (const enabled of [false, true]) {
    let calls = 0;
    let comparisons = 0;
    const config = {
      DATABASE_URL: stagingTestUrl,
      ...(enabled ? { SEO_PUBLIC_ORIGIN: 'https://pfc.example', SEO_INDEXABLE: 'true' } : {}),
    };
    const summary = await auditLinux(root, ['--env=runtime.env', '--port=9999'], {
      loadRuntime: () => config,
      runtime: (options) => {
        assert.equal(options.env, 'runtime.env');
        return container;
      },
      compareEnvironment: (containerId, expected) => {
        comparisons++;
        assert.equal(containerId, id);
        assert.equal(expected.DATABASE_URL, stagingTestUrl);
        assert.equal(expected.SEO_INDEXABLE, enabled ? 'true' : null);
        assert.equal(expected.SMOKE_MODE, null);
      },
      preflight: async () => {},
      gather: (target, profile) => {
        calls++;
        const result = report(target, profile);
        result.audits['is-crawlable'].score = Number(enabled);
        result.categories.seo.score = enabled ? 0.95 : 0.63;
        return result;
      },
    });
    assert.equal(calls, 12);
    assert.ok(comparisons > calls);
    assert.equal(summary.status, 'PASS');
    assert.equal(summary.runtimeProfile, 'explicit');
    assert.deepEqual(
      summary.results.map((r) => r.route),
      ['/about', '/about', '/about/foundation', '/about/foundation'],
    );
  }
});

test('explicit audits refuse other database targets and configuration mismatch before requests', async (t) => {
  const root = fixture(t);
  const deps = {
    runtime: () => container,
    preflight: () => assert.fail('must not fetch'),
    gather: () => assert.fail('must not audit'),
  };
  await assert.rejects(
    auditLinux(root, ['--env=runtime.env'], {
      ...deps,
      loadRuntime: () => ({ DATABASE_URL: stagingTestUrl.replace('staging_test', 'staging') }),
    }),
    /staging-test/,
  );
  await assert.rejects(
    auditLinux(root, ['--env=runtime.env'], {
      ...deps,
      loadRuntime: () => ({ DATABASE_URL: stagingTestUrl }),
      compareEnvironment: () => {
        throw new Error('mismatch');
      },
    }),
    /mismatch/,
  );
});

test('runtime comparison transmits configuration only on stdin, including missing keys', () => {
  const expected = { DATABASE_URL: stagingTestUrl, SEO_INDEXABLE: null, SMOKE_MODE: null };
  assertRuntimeEnvironment(id, expected, (cmd, argv, options) => {
    assert.equal(cmd, 'docker');
    assert.equal(argv[2], id);
    assert.ok(!argv.join(' ').includes(stagingTestUrl));
    assert.deepEqual(JSON.parse(options.input), expected);
    assert.deepEqual(options.stdio, ['pipe', 'ignore', 'ignore']);
    return { status: 0 };
  });
  assert.throws(
    () => assertRuntimeEnvironment(id, expected, () => ({ status: 1 })),
    /does not match/,
  );
});

test('Astro policy gates exact score and zero/8192 byte boundaries, with warnings for lab metrics', () => {
  const sample = {
    performance: 95,
    accessibility: 100,
    seo: 66,
    crawlable: 0,
    'largest-contentful-paint': 1000,
    'total-blocking-time': 100,
    'cumulative-layout-shift': 0.05,
    'script-transfer-bytes': 0,
    'stylesheet-transfer-bytes': 0,
    'total-transfer-bytes': 8192,
  };
  for (const route of astroPolicy.routes) {
    const check = (overrides) => summarizeStatic(Array(3).fill({ ...sample, ...overrides }), route);
    assert.equal(check({}).status, 'PASS');
    assert.equal(check({ performance: 90 }).status, 'WARN');
    assert.equal(check({ performance: 94 }).status, 'WARN');
    assert.equal(check({ performance: 89 }).status, 'FAIL');
    assert.equal(check({ accessibility: 95 }).status, 'WARN');
    assert.equal(check({ accessibility: 99 }).status, 'WARN');
    assert.equal(check({ accessibility: 94 }).status, 'FAIL');
    for (const [metric, value] of [
      ['largest-contentful-paint', 1000.1],
      ['total-blocking-time', 100.1],
      ['cumulative-layout-shift', 0.0501],
    ])
      assert.equal(check({ [metric]: value }).status, 'WARN');
    for (const [type, limit] of Object.entries(astroPolicy.transferBudgets[route])) {
      const key = type + '-transfer-bytes';
      assert.deepEqual(check({}).transfers[type], {
        median: limit,
        limit,
        status: 'PASS',
        values: [limit, limit, limit],
      });
      assert.equal(check({ [key]: limit + 1 }).status, 'FAIL');
      assert.throws(() => check({ [key]: -1 }));
      assert.throws(() => check({ [key]: null }));
      assert.throws(() => check({ [key]: 0.5 }));
    }
    // Isolated scheduling outliers must not override the median; any crawlability mismatch fails.
    const outlier = { ...sample, performance: 86, 'total-blocking-time': 552 };
    assert.equal(summarizeStatic([outlier, sample, sample], route).status, 'PASS');
    assert.equal(
      summarizeStatic([{ ...sample, crawlable: 1 }, sample, sample], route).status,
      'FAIL',
    );
    assert.throws(() => summarizeStatic([sample, sample], route), /Incomplete/);
    assert.throws(() => check({ performance: 101 }));
    assert.throws(() => check({ 'largest-contentful-paint': -1 }));
  }
  assert.throws(() => summarizeStatic([sample, sample, sample], '/demo'), /Missing route/);
  assert.throws(() => summarizeStatic([sample, sample, sample], '/about'), /Missing route/);
});
