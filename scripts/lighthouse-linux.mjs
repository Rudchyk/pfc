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
import { parseStartOptions, verifyRelease } from './start-linux.mjs';
import {
  diagnosticLimits,
  profiles,
  repetitions,
  routes,
  scores,
  transferBudgets,
} from './lighthouse-policy.mjs';

const labelPrefix = 'pfc.release.';
const labelKeys = ['app', 'name', 'revision', 'sha256', 'profile', 'port'];

export function parseAuditOptions(args) {
  const options = parseStartOptions(args);
  if (options.env !== undefined) {
    throw new Error('Only DB-free smoke is supported; --release and --port are optional.');
  }
  return options;
}

function docker(args) {
  const result = spawnSync('docker', args, {
    encoding: 'utf8',
    shell: false,
    timeout: 15000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (result.error || result.status !== 0) throw new Error('Cannot verify running Docker release.');
  return result.stdout.trim();
}

// Read only non-secret fields. Never inspect container environment variables.
export function findRuntime(options, run = docker, env = process.env) {
  // A remote Docker daemon cannot establish identity of a listener on this host.
  const endpoint =
    !env.DOCKER_CONTEXT && env.DOCKER_HOST
      ? env.DOCKER_HOST
      : run(['context', 'inspect', '--format', '{{(index .Endpoints "docker").Host}}']);
  if (!/^(unix:\/\/|npipe:\/\/)/.test(endpoint))
    throw new Error('Lighthouse requires a local Docker daemon.');
  const matches = run([
    'ps',
    '--no-trunc',
    '--filter',
    'label=' + labelPrefix + 'port=' + options.port,
    '--format',
    '{{.ID}}',
  ])
    .split(/\s+/)
    .filter(Boolean);
  if (matches.length !== 1 || !/^[a-f0-9]{64}$/.test(matches[0]))
    throw new Error('Expected exactly one labelled running Linux release on the selected port.');
  const id = matches[0];
  const fields = labelKeys.map(
    (key) => '"' + key + '":{{json (index .Config.Labels "' + labelPrefix + key + '")}}',
  );
  const template =
    '{' +
    [
      ...fields,
      '"running":{{json .State.Running}}',
      '"ports":{{json .NetworkSettings.Ports}}',
      '"mounts":{{json .Mounts}}',
    ].join(',') +
    '}';
  let data;
  try {
    data = JSON.parse(run(['inspect', '--type', 'container', '--format', template, id]));
  } catch {
    throw new Error('Cannot inspect selected Linux release.');
  }
  const ports = data.ports?.['3000/tcp'];
  if (
    data.running !== true ||
    data.app !== options.app ||
    typeof data.name !== 'string' ||
    (options.release !== undefined && data.name !== options.release) ||
    !/^[a-f0-9]{40}$/.test(data.revision) ||
    !/^[a-f0-9]{64}$/.test(data.sha256) ||
    data.profile !== 'smoke' ||
    data.port !== String(options.port) ||
    !Array.isArray(ports) ||
    ports.length !== 1 ||
    ports[0].HostIp !== '127.0.0.1' ||
    ports[0].HostPort !== String(options.port) ||
    !Array.isArray(data.mounts) ||
    !data.mounts.some((m) => m.Type === 'bind' && m.Destination === '/release' && m.RW === false)
  ) {
    throw new Error('Running Docker target is not the selected verified DB-free smoke release.');
  }
  // Untrusted container labels must never select a path outside canonical release storage.
  parseStartOptions(['--app=' + options.app, '--release=' + data.name]);
  return { id, name: data.name, revision: data.revision, digest: data.sha256 };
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
  return {
    metrics,
    transfers,
    status: [...Object.values(metrics), ...Object.values(transfers)].some(
      (m) => m.status === 'FAIL',
    )
      ? 'FAIL'
      : Object.values(metrics).some((m) => m.status === 'WARN')
        ? 'WARN'
        : 'PASS',
  };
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
    runtime = findRuntime,
    gather = collect,
    preflight = async (url) => {
      const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(10000) });
      await response.body?.cancel();
      if (response.status !== 200 || !response.headers.get('content-type')?.includes('text/html'))
        throw new Error('Expected a successful HTML route.');
    },
  } = {},
) {
  const options = parseAuditOptions(args);
  const container = runtime(options);
  const name = options.release ?? container.name;
  const release = await verifyRelease(root, name, releasesDir, options.app);
  if (
    container.name !== name ||
    container.revision !== release.revision ||
    container.digest !== release.digest
  )
    throw new Error('Running Docker target does not match the verified release metadata.');
  // Pin the resolved name and identity throughout the entire audit, not the newest directory.
  options.release = name;
  const checkRuntime = () => {
    const current = runtime(options);
    if (
      current.id !== container.id ||
      current.name !== name ||
      current.revision !== release.revision ||
      current.digest !== release.digest
    )
      throw new Error('Running release changed during audit.');
  };
  checkRuntime();
  console.log(
    '[PASS] Audit target verified: ' + release.revision + ' (' + options.app + '/' + name + ')',
  );
  const directory = reportDirectory(root);
  const summary = {
    release: options.release,
    revision: release.revision,
    sha256: release.digest,
    app: options.app,
    runtimeProfile: 'smoke',
    target: 'http://127.0.0.1:' + options.port,
    measurement: 'lab',
    host: { node: process.version, platform: process.platform, arch: process.arch },
    policy: { scores, diagnosticLimits, transferBudgets, repetitions },
    status: 'INCOMPLETE',
    results: [],
  };
  try {
    for (const route of routes) {
      const url = summary.target + route;
      checkRuntime();
      await preflight(url);
      for (const profile of profiles) {
        const measurements = [];
        const reports = [];
        for (let run = 1; run <= repetitions; run++) {
          checkRuntime();
          const name =
            (route === '/' ? 'home' : route.slice(1).replaceAll('/', '-')) +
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
        summary.results.push({ route, profile, ...summarize(measurements, route), reports });
        const result = summary.results.at(-1);
        console.log('[' + result.status + '] ' + route + ' ' + profile);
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
    checkRuntime();
    summary.status = summary.results.some((result) => result.status === 'FAIL')
      ? 'FAIL'
      : summary.results.some((result) => result.status === 'WARN')
        ? 'WARN'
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
