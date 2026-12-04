import { spawnSync } from 'node:child_process';
import { accessSync, constants, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  artifactName,
  checksum,
  csvField,
  requireDirectory,
  resolveWebReleaseStorage,
} from './release-storage.mjs';

const releasePattern = /^(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z)_([a-f0-9]{12})$/;
const runtimeKeys = ['TEST_ROOT_RUNTIME_VAR', 'TEST_WEB_RUNTIME_VAR', 'NEXT_TEST_WEB_VAR'];
const runtimeImage = 'node:24.20.0-bookworm-slim';

export function parseStartOptions(args) {
  const options = { port: 3017 };
  const seen = new Set();
  for (const argument of args) {
    const match = /^--(release|port|env)=(.+)$/.exec(argument);
    if (!match || seen.has(match[1])) throw new Error('Invalid or repeated start option.');
    const [, key, value] = match;
    seen.add(key);
    options[key] = value;
  }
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

export function latestRelease(root, releasesDir) {
  const web = resolveWebReleaseStorage(root, releasesDir);
  // The builder publishes canonical UTC names atomically; staging and unrelated names are ignored.
  const names = readdirSync(web)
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

export async function verifyRelease(root, name, releasesDir) {
  const match = releasePattern.exec(name);
  if (!match) throw new Error('Invalid release directory name.');
  const directory = join(resolveWebReleaseStorage(root, releasesDir), name);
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
  const digest = /^([a-f0-9]{64}) {2}web-standalone\.tar\.gz\n?$/.exec(
    readFileSync(sidecar, 'utf8'),
  );
  if (!digest || digest[1] !== (await checksum(archive)))
    throw new Error('Release checksum mismatch.');
  return { directory, revision };
}

export function runtimeEnvironment(root, envPath) {
  if (envPath === undefined)
    return {
      TEST_ROOT_RUNTIME_VAR: 'smoke-root',
      TEST_WEB_RUNTIME_VAR: 'smoke-web',
      NEXT_TEST_WEB_VAR: 'smoke-next',
    };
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
  try {
    return JSON.parse(result.stdout);
  } catch {
    throw new Error('Cannot read selected runtime configuration.');
  }
}

function runDocker(args, options) {
  const result = spawnSync('docker', args, { ...options, shell: false, stdio: 'inherit' });
  if (result.error || result.status !== 0) throw new Error('Docker runtime stopped or failed.');
}

export async function startLinux(
  root,
  args,
  { releasesDir = process.env.RELEASES_DIR, run = runDocker } = {},
) {
  const options = parseStartOptions(args);
  const name = options.release ?? latestRelease(root, releasesDir);
  const release = await verifyRelease(root, name, releasesDir);
  const runtime = runtimeEnvironment(root, options.env);
  const env = { ...process.env, ...runtime };
  delete env.DATABASE_URL;
  delete env.TEST_DATABASE_URL;
  const dockerArgs = [
    'run',
    '--rm',
    '--init',
    '--user',
    'node',
    '--platform',
    'linux/amd64',
    '--publish',
    '127.0.0.1:' + options.port + ':3000',
    '--mount',
    'type=bind,' + csvField('source=' + release.directory) + ',target=/release,readonly',
    '--env',
    'NODE_ENV=production',
    '--env',
    'HOSTNAME=0.0.0.0',
    '--env',
    'PORT=3000',
    '--env',
    'NEXT_TELEMETRY_DISABLED=1',
    ...Object.keys(runtime).flatMap((key) => ['--env', key]),
    runtimeImage,
    'sh',
    '-ec',
    'cd /release; sha256sum -c web-standalone.tar.gz.sha256; mkdir /tmp/release; tar -xzf web-standalone.tar.gz -C /tmp/release; cd /tmp/release; test -f apps/web/server.js; test -d apps/web/public; test -d apps/web/.next/static; exec node apps/web/server.js',
  ];
  console.log('[PASS] Release verified: ' + release.revision + ' (' + name + ')');
  console.log(
    'Starting http://127.0.0.1:' +
      options.port +
      ' (runtime: ' +
      (options.env === undefined ? 'smoke' : 'explicit env file') +
      '). Ctrl+C to stop.',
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
