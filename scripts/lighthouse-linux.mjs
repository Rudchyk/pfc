import { spawnSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseStartOptions, runtimeEnvironment, verifyRelease } from './start-linux.mjs';
import {
  assertRuntimeEnvironment,
  expectedRuntimeEnvironment,
  findRuntime,
} from './release-runtime.mjs';
export { findRuntime } from './release-runtime.mjs';
import { verifiedStaticTarget } from './static-release-verification.mjs';
import {
  diagnosticLimits,
  profiles,
  repetitions,
  routes,
  scores,
  seoScores,
  seoRoutes,
  transferBudgets,
} from './lighthouse-policy.mjs';

export function parseAuditOptions(args) {
  return parseStartOptions(args);
}

export function readMeasurement(report, url, profile) {
  if (
    report.runtimeError ||
    report.requestedUrl !== url ||
    report.finalDisplayedUrl !== url ||
    report.configSettings?.formFactor !== profile ||
    report.audits?.['http-status-code']?.score !== 1
  ) {
    throw new Error('Lighthouse did not complete the expected route/profile successfully.');
  }
  const results = {};
  const seo = report.categories?.seo?.score;
  const crawlable = report.audits?.['is-crawlable']?.score;
  if (!Number.isFinite(seo) || seo < 0 || seo > 1 || ![0, 1].includes(crawlable))
    throw new Error('Missing or invalid Lighthouse SEO result.');
  results.seo = Math.round(seo * 100);
  results.crawlable = crawlable;
  for (const category of Object.keys(scores)) {
    const value = report.categories?.[category]?.score;
    if (!Number.isFinite(value) || value < 0 || value > 1)
      throw new Error('Missing or invalid Lighthouse category score.');
    results[category] = Math.round(value * 100);
  }
  for (const metric of Object.keys(diagnosticLimits)) {
    const value = report.audits?.[metric]?.numericValue;
    if (!Number.isFinite(value) || value < 0)
      throw new Error('Missing or invalid Lighthouse metric.');
    results[metric] = value;
  }
  const resources = report.audits?.['resource-summary']?.details?.items;
  for (const type of ['script', 'stylesheet', 'total']) {
    const value = resources?.find((item) => item.resourceType === type)?.transferSize;
    if (!Number.isSafeInteger(value) || value < 0)
      throw new Error('Missing or invalid resource transfer size.');
    results[type + '-transfer-bytes'] = value;
  }
  return results;
}

export function summarizeSeo(measurements, indexable) {
  if (measurements.length !== repetitions) throw new Error('Incomplete SEO measurements.');
  if (
    measurements.some(
      (m) => !Number.isFinite(m.seo) || m.seo < 0 || m.seo > 100 || ![0, 1].includes(m.crawlable),
    )
  )
    throw new Error('Invalid SEO measurements.');
  const scores = measurements.map((m) => m.seo);
  const median = scores.toSorted((a, b) => a - b)[1];
  const crawlable = measurements.map((m) => m.crawlable);
  const status = crawlable.some((value) => value !== Number(indexable))
    ? 'FAIL'
    : !indexable
      ? 'PASS'
      : median < seoScores.minimum
        ? 'FAIL'
        : median < seoScores.target
          ? 'WARN'
          : 'PASS';
  return { median, values: scores, crawlable, indexable, status };
}

export function summarize(measurements, route) {
  if (!Object.hasOwn(transferBudgets, route)) throw new Error('Missing route transfer budget.');
  const budgets = transferBudgets[route];
  if (measurements.length !== repetitions) throw new Error('Incomplete Lighthouse repetitions.');
  const metrics = {};
  for (const [key, limit] of Object.entries({ ...scores, ...diagnosticLimits })) {
    const values = measurements.map((m) => m[key]);
    if (values.some((value) => !Number.isFinite(value)))
      throw new Error('Invalid Lighthouse measurement.');
    const median = values.toSorted((a, b) => a - b)[1];
    const status =
      typeof limit === 'number'
        ? median <= limit
          ? 'PASS'
          : 'WARN'
        : median < limit.minimum
          ? 'FAIL'
          : median < limit.target
            ? 'WARN'
            : 'PASS';
    metrics[key] = { median, status, values };
  }
  const transfers = Object.fromEntries(
    ['script', 'stylesheet', 'total'].map((type) => {
      const values = measurements.map((m) => m[type + '-transfer-bytes']);
      if (values.some((value) => !Number.isFinite(value) || value < 0))
        throw new Error('Invalid Lighthouse transfer measurement.');
      const median = values.toSorted((a, b) => a - b)[1];
      const limit = budgets[type];
      if (!Number.isSafeInteger(limit) || limit <= 0) throw new Error('Invalid transfer budget.');
      return [type, { median, limit, status: median <= limit ? 'PASS' : 'FAIL', values }];
    }),
  );
  const seo = summarizeSeo(measurements, false);
  return {
    metrics,
    transfers,
    seo,
    status: [...Object.values(metrics), ...Object.values(transfers), seo].some(
      (m) => m.status === 'FAIL',
    )
      ? 'FAIL'
      : [...Object.values(metrics), seo].some((m) => m.status === 'WARN')
        ? 'WARN'
        : 'PASS',
  };
}

// Collect the Astro baseline without inventing performance or transfer thresholds.
// The approved noindex contract still gates each sample.
const staticRoutes = ['/', '/about/'];

export function summarizeStaticBaseline(measurements) {
  if (measurements.length !== repetitions) throw new Error('Incomplete Astro baseline.');
  const median = (key) => {
    const values = measurements.map((m) => m[key]);
    if (values.some((v) => !Number.isFinite(v) || v < 0))
      throw new Error('Invalid Astro baseline measurement.');
    return { median: values.toSorted((a, b) => a - b)[1], values };
  };
  const metrics = Object.fromEntries(
    Object.keys({ ...scores, ...diagnosticLimits }).map((key) => [key, median(key)]),
  );
  const transfers = Object.fromEntries(
    ['script', 'stylesheet', 'total'].map((type) => [type, median(type + '-transfer-bytes')]),
  );
  const seo = summarizeSeo(measurements, false);
  return { metrics, transfers, seo, status: seo.status === 'FAIL' ? 'FAIL' : 'BASELINE' };
}

function reportDirectory(root) {
  let parent = root;
  for (const name of ['tmp', 'lighthouse']) {
    parent = join(parent, name);
    if (!existsSync(parent)) mkdirSync(parent);
    if (!lstatSync(parent).isDirectory())
      throw new Error('Report storage must be a regular directory.');
  }
  return mkdtempSync(join(parent, new Date().toISOString().replaceAll(':', '-') + '_'));
}

function collect(url, profile, base) {
  const require = createRequire(import.meta.url);
  const manifest = require.resolve('lighthouse/package.json');
  const cli = join(dirname(manifest), JSON.parse(readFileSync(manifest, 'utf8')).bin.lighthouse);
  const args = [
    cli,
    url,
    '--quiet',
    '--chrome-flags=--headless',
    '--output=html',
    '--output=json',
    '--output-path=' + base,
  ];
  if (profile === 'desktop') args.push('--preset=desktop');
  const result = spawnSync(process.execPath, args, {
    shell: false,
    // Keep private dotenv values (including DB credentials) out of Chrome and the CLI.
    env: Object.fromEntries(
      Object.entries(process.env).filter(
        ([key]) =>
          /^(PATH|HOME|USER|USERNAME|USERPROFILE|HOMEDRIVE|HOMEPATH|SYSTEMROOT|WINDIR|COMSPEC|PROGRAMFILES|PROGRAMFILES\(X86\)|PROGRAMW6432|LOCALAPPDATA|APPDATA|TEMP|TMP|TMPDIR|LANG|LC_.*|XDG_.*|DISPLAY|WAYLAND_DISPLAY|CHROME_PATH|PATHEXT|LD_LIBRARY_PATH)$/i.test(
            key,
          ) && key.toUpperCase() !== 'CHROME_FLAGS',
      ),
    ),
    stdio: 'ignore',
  });
  if (result.error || result.status !== 0)
    throw new Error('Lighthouse CLI failed. Verify local Chrome and the selected runtime.');
  const html = base + '.report.html';
  const json = base + '.report.json';
  if (!lstatSync(html).isFile() || !lstatSync(json).isFile())
    throw new Error('Missing Lighthouse HTML or JSON report.');
  try {
    return JSON.parse(readFileSync(json, 'utf8'));
  } catch {
    throw new Error('Malformed Lighthouse JSON report.');
  }
}

export async function auditLinux(
  root,
  args,
  {
    releasesDir = process.env.RELEASES_DIR,
    runtime = (options) =>
      findRuntime(
        options,
        undefined,
        undefined,
        options.app === 'astro' ? 'static' : options.env === undefined ? 'smoke' : 'explicit',
      ),
    loadRuntime = runtimeEnvironment,
    compareEnvironment = assertRuntimeEnvironment,
    gather = collect,
    staticFetch = fetch,
    preflight = async (url) => {
      const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(10000) });
      await response.body?.cancel();
      if (response.status !== 200 || !response.headers.get('content-type')?.includes('text/html'))
        throw new Error('Expected a successful HTML route.');
    },
  } = {},
) {
  const options = parseAuditOptions(args);
  const staticApp = options.app === 'astro';
  const explicit = options.env !== undefined;
  const config = explicit ? loadRuntime(root, options.env, options.app) : {};
  if (explicit) {
    // The explicit audit visits only the public, database-independent pages.
    // Never accept the working staging or production database.
    const target = new URL(config.DATABASE_URL ?? 'invalid:');
    if (target.pathname !== '/pfc_staging_test' || target.hostname !== 'host.docker.internal')
      throw new Error('Explicit Lighthouse audit requires the isolated staging-test runtime.');
  }
  const expected = explicit ? expectedRuntimeEnvironment(options.app, config) : null;
  const indexable = config.SEO_INDEXABLE === 'true';
  const staticTarget = staticApp
    ? await verifiedStaticTarget(root, options, { releasesDir, runtime, request: staticFetch })
    : null;
  const container = staticTarget?.container ?? runtime(options);
  const name = options.release ?? container.name;
  const release = staticApp
    ? { revision: container.revision, digest: container.digest }
    : await verifyRelease(root, name, releasesDir, options.app);
  if (
    container.name !== name ||
    container.revision !== release.revision ||
    container.digest !== release.digest
  )
    throw new Error('Running Docker target does not match the verified release metadata.');
  // Pin the resolved name and identity throughout the entire audit, not the newest directory.
  options.release = name;
  const checkRuntime =
    staticTarget?.check ??
    (() => {
      const current = runtime(options);
      if (
        current.id !== container.id ||
        current.name !== name ||
        current.revision !== release.revision ||
        current.digest !== release.digest
      )
        throw new Error('Running release changed during audit.');
      if (expected) compareEnvironment(current.id, expected);
    });
  await checkRuntime();
  console.log(
    '[PASS] Audit target verified: ' + release.revision + ' (' + options.app + '/' + name + ')',
  );
  const directory = reportDirectory(root);
  const summary = {
    release: options.release,
    revision: release.revision,
    sha256: release.digest,
    app: options.app,
    runtimeProfile: staticApp ? 'static' : explicit ? 'explicit' : 'smoke',
    target: 'http://127.0.0.1:' + options.port,
    measurement: 'lab',
    host: { node: process.version, platform: process.platform, arch: process.arch },
    policy: staticApp
      ? { mode: 'baseline-only', routes: staticRoutes, repetitions, indexable: false }
      : { scores, diagnosticLimits, transferBudgets, repetitions, seoScores, seoRoutes },
    status: 'INCOMPLETE',
    results: [],
  };
  try {
    for (const route of staticApp ? staticRoutes : explicit ? seoRoutes : routes) {
      const url = summary.target + route;
      await checkRuntime();
      if (!staticApp) await preflight(url);
      for (const profile of profiles) {
        const measurements = [];
        const reports = [];
        for (let run = 1; run <= repetitions; run++) {
          await checkRuntime();
          const name =
            (route === '/' ? 'home' : route.slice(1).replace(/\/$/, '').replaceAll('/', '-')) +
            '-' +
            profile +
            '-' +
            run;
          const report = gather(url, profile, join(directory, name));
          measurements.push(readMeasurement(report, url, profile));
          reports.push({
            html: name + '.report.html',
            json: name + '.report.json',
            lighthouseVersion: report.lighthouseVersion,
            userAgent: report.userAgent,
            environment: report.environment,
            settings: report.configSettings,
          });
        }
        // New SEO routes have no approved transfer/performance baseline; do not invent budgets.
        const seoOnly = explicit ? summarizeSeo(measurements, indexable) : null;
        summary.results.push({
          route,
          profile,
          ...(seoOnly
            ? { seo: seoOnly, status: seoOnly.status, transfers: {} }
            : staticApp
              ? summarizeStaticBaseline(measurements)
              : summarize(measurements, route)),
          reports,
        });
        const result = summary.results.at(-1);
        console.log('[' + result.status + '] ' + route + ' ' + profile);
        console.log(
          '  [' +
            result.seo.status +
            '] SEO ' +
            result.seo.median +
            ' (expected ' +
            (result.seo.indexable ? 'indexable' : 'noindex') +
            ')',
        );
        if (staticApp) {
          console.log(
            '  ' + JSON.stringify({ metrics: result.metrics, transfers: result.transfers }),
          );
        }
        for (const [type, transfer] of Object.entries(result.transfers)) {
          if (transfer.status === 'FAIL')
            console.log(
              '  [FAIL] ' +
                type +
                ' transfer: ' +
                transfer.median +
                ' > ' +
                transfer.limit +
                ' bytes',
            );
        }
      }
    }
    await checkRuntime();
    summary.status = summary.results.some((result) => result.status === 'FAIL')
      ? 'FAIL'
      : summary.results.some((result) => result.status === 'WARN')
        ? 'WARN'
        : staticApp
          ? 'BASELINE'
          : 'PASS';
  } finally {
    writeFileSync(join(directory, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
    console.log('Lighthouse reports: ' + directory);
  }
  return summary;
}

if (import.meta.main) {
  try {
    const result = await auditLinux(
      fileURLToPath(new URL('../', import.meta.url)),
      process.argv.slice(2),
    );
    if (result.status === 'FAIL') process.exitCode = 1;
  } catch (error) {
    console.error('[FAIL] ' + error.message);
    process.exitCode = 1;
  }
}
