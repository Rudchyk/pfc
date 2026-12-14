import { spawnSync } from 'node:child_process';
import { accessSync, constants, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { releaseApp } from './release-apps.mjs';
import { startStaticRelease } from './start-static-release.mjs';
import {
  checksum,
  csvField,
  requireDirectory,
  resolveArtifactStorage,
} from './release-storage.mjs';

const releasePattern = /^(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z)_([a-f0-9]{12})$/;
const runtimeImage = 'node:24.23.0-bookworm-slim';

export function parseStartOptions(args) {
  const options = { app: 'web' };
  const seen = new Set();
  for (const argument of args) {
    const match = /^--(app|release|port|env)=(.+)$/.exec(argument);
    if (!match || seen.has(match[1])) throw new Error('Invalid or repeated start option.');
    const [, key, value] = match;
    seen.add(key);
    options[key] = value;
  }
  const app = releaseApp(options.app);
  if (app.kind === 'static' && options.env !== undefined)
    throw new Error('Static releases do not accept --env.');
  options.port ??= app.defaultPort;
  if (options.release !== undefined && !releasePattern.test(options.release)) {
    throw new Error(
      'Specify --release=<timestamp>_<commit> using the exact release directory name.',
    );
  }
  if (
    !/^[0-9]+$/.test(String(options.port)) ||
    Number(options.port) < 1024 ||
    Number(options.port) > 65535
  ) {
    throw new Error('Port must be between 1024 and 65535.');
  }
  options.port = Number(options.port);
  return options;
}

export function latestRelease(root, releasesDir, appName) {
  return latestArtifact(root, releasesDir, releaseApp(appName));
}

export function latestArtifact(root, releasesDir, artifact) {
  const storage = resolveArtifactStorage(root, releasesDir, artifact.name);
  // The builder publishes canonical UTC names atomically; staging and unrelated names are ignored.
  const names = readdirSync(storage)
    .filter((name) => releasePattern.test(name))
    .sort()
    .reverse();
  if (!names.length) throw new Error('No published Linux release found.');
  if (names.length > 1 && releasePattern.exec(names[0])[1] === releasePattern.exec(names[1])[1]) {
    throw new Error('Newest release timestamp is ambiguous; specify --release.');
  }
  // Never skip an invalid newest canonical entry or silently fall back to an older release.
  return names[0];
}

export async function verifyRelease(root, name, releasesDir, appName) {
  return verifyArtifact(root, name, releasesDir, releaseApp(appName));
}

export async function verifyArtifact(root, name, releasesDir, artifact) {
  const artifactName = artifact.artifactName;
  const match = releasePattern.exec(name);
  if (!match) throw new Error('Invalid release directory name.');
  const directory = join(resolveArtifactStorage(root, releasesDir, artifact.name), name);
  requireDirectory(directory);
  const archive = join(directory, artifactName);
  const sidecar = archive + '.sha256';
  const revisionFile = join(directory, 'revision.txt');
  for (const path of [archive, sidecar, revisionFile]) {
    const info = lstatSync(path);
    if (!info.isFile() || info.size === 0) throw new Error('Invalid release archive or metadata.');
  }
  const revision = readFileSync(revisionFile, 'utf8').trim();
  if (!/^[a-f0-9]{40}$/.test(revision) || !revision.startsWith(match[2])) {
    throw new Error('Release revision does not match directory name.');
  }
  const sidecarContents = readFileSync(sidecar, 'utf8');
  const digest = await checksum(archive);
  const expected = digest + '  ' + artifactName;
  if (sidecarContents !== expected && sidecarContents !== expected + '\n')
    throw new Error('Release checksum mismatch.');
  return { directory, revision, digest };
}

export function runtimeEnvironment(root, envPath, appName) {
  const app = releaseApp(appName);
  if (app.kind !== 'node') throw new Error('Static releases do not have a runtime environment.');
  const runtimeKeys = app.runtimeKeys;
  if (envPath === undefined) return { ...app.smokeEnv };
  const file = resolve(root, envPath);
  try {
    if (!lstatSync(file).isFile()) throw new Error();
    accessSync(file, constants.R_OK);
  } catch {
    throw new Error('Runtime env file must be an existing readable regular file.');
  }
  const env = { ...process.env };
  // Never let the storage lookup's local environment leak into the selected runtime file.
  for (const key of runtimeKeys) delete env[key];
  const dotenv = createRequire(import.meta.url).resolve('dotenv-cli/cli.js');
  const code =
    'console.log(JSON.stringify(Object.fromEntries(' +
    JSON.stringify(runtimeKeys) +
    '.filter(key => process.env[key] !== undefined).map(key => [key, process.env[key]]))))';
  const result = spawnSync(
    process.execPath,
    [dotenv, '--no-expand', '-e', file, '--', process.execPath, '-e', code],
    {
      cwd: root,
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  if (result.error || result.status !== 0)
    throw new Error('Cannot load selected runtime configuration.');
  let runtime;
  try {
    runtime = JSON.parse(result.stdout);
  } catch {
    throw new Error('Cannot read selected runtime configuration.');
  }
  // An explicit file must have a valid database URL; it cannot opt into smoke.
  return app.prepareRuntime(runtime);
}

function runDocker(args, options) {
  const result = spawnSync('docker', args, { ...options, shell: false, stdio: 'inherit' });
  if (result.error || result.status !== 0) throw new Error('Docker runtime stopped or failed.');
}

export async function startLinux(
  root,
  args,
  { releasesDir = process.env.RELEASES_DIR, run = runDocker, assertDaemon } = {},
) {
  const options = parseStartOptions(args);
  const app = releaseApp(options.app);
  const name = options.release ?? latestRelease(root, releasesDir, app.name);
  const release = await verifyRelease(root, name, releasesDir, app.name);
  if (app.kind === 'static')
    return startStaticRelease(root, app, options, name, release, run, assertDaemon);
  const runtime = runtimeEnvironment(root, options.env, app.name);
  const profile = options.env === undefined ? 'smoke' : 'explicit';
  const env = { ...process.env };
  delete env.DATABASE_URL;
  delete env.SMOKE_MODE;
  delete env.TEST_DATABASE_URL;
  for (const key of app.runtimeKeys) delete env[key];
  Object.assign(env, runtime);
  const dockerArgs = [
    'run',
    '--rm',
    '--init',
    '--user',
    'node',
    '--platform',
    'linux/amd64',
    '--label',
    'pfc.release.app=' + app.name,
    '--label',
    'pfc.release.name=' + name,
    '--label',
    'pfc.release.revision=' + release.revision,
    '--label',
    'pfc.release.sha256=' + release.digest,
    '--label',
    'pfc.release.profile=' + profile,
    '--label',
    'pfc.release.port=' + options.port,
    '--publish',
    '127.0.0.1:' + options.port + ':' + app.internalPort,
    '--mount',
    'type=bind,' + csvField('source=' + release.directory) + ',target=/release,readonly',
    '--env',
    'NODE_ENV=production',
    '--env',
    'HOSTNAME=0.0.0.0',
    '--env',
    'PORT=' + app.internalPort,
    '--env',
    'NEXT_TELEMETRY_DISABLED=1',
    ...Object.keys(runtime).flatMap((key) => ['--env', key]),
    runtimeImage,
    'sh',
    '-ec',
    [
      'cd /release',
      'sha256sum -c ' + app.artifactName + '.sha256',
      'mkdir /tmp/release',
      'tar -xzf ' + app.artifactName + ' -C /tmp/release',
      'cd /tmp/release',
      'test -f ' + app.entrypoint,
      ...app.requiredDirectories.map((directory) => 'test -d ' + directory),
      'exec node ' + app.entrypoint,
    ].join('; '),
  ];
  console.log('[PASS] Release verified: ' + release.revision + ' (' + app.name + '/' + name + ')');
  console.log(
    'Starting http://127.0.0.1:' + options.port + ' (runtime: ' + profile + '). Ctrl+C to stop.',
  );
  run(dockerArgs, { cwd: root, env });
}

if (import.meta.main) {
  try {
    await startLinux(fileURLToPath(new URL('../', import.meta.url)), process.argv.slice(2));
  } catch (error) {
    console.error('[FAIL] ' + error.message);
    process.exitCode = 1;
  }
}
