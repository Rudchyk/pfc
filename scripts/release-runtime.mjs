import { spawnSync } from 'node:child_process';
import { parseStartOptions } from './start-linux.mjs';
import { releaseApp } from './release-apps.mjs';

const labelPrefix = 'pfc.release.';
const labelKeys = ['app', 'name', 'revision', 'sha256', 'profile', 'port'];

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
export function findRuntime(options, run = docker, env = process.env, profile = 'smoke') {
  // A remote Docker daemon cannot establish identity of a listener on this host.
  const endpoint =
    !env.DOCKER_CONTEXT && env.DOCKER_HOST
      ? env.DOCKER_HOST
      : run(['context', 'inspect', '--format', '{{(index .Endpoints "docker").Host}}']);
  if (!/^(unix:\/\/|npipe:\/\/)/.test(endpoint))
    throw new Error('Release verification requires a local Docker daemon.');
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
    data.profile !== profile ||
    data.port !== String(options.port) ||
    !Array.isArray(ports) ||
    ports.length !== 1 ||
    ports[0].HostIp !== '127.0.0.1' ||
    ports[0].HostPort !== String(options.port) ||
    !Array.isArray(data.mounts) ||
    !data.mounts.some((m) => m.Type === 'bind' && m.Destination === '/release' && m.RW === false)
  ) {
    throw new Error('Running Docker target is not the selected verified ' + profile + ' release.');
  }
  // Untrusted container labels must never select a path outside canonical release storage.
  parseStartOptions(['--app=' + options.app, '--release=' + data.name]);
  return { id, name: data.name, revision: data.revision, digest: data.sha256 };
}

// Include absent keys so an unexpected configuration cannot match the selected file.
export function expectedRuntimeEnvironment(appName, config) {
  return Object.fromEntries(
    [...releaseApp(appName).runtimeKeys, 'SMOKE_MODE'].map((key) => [key, config[key] ?? null]),
  );
}

// Compare selected runtime keys inside the container; never return values or put secrets in argv.
export function assertRuntimeEnvironment(id, expected, run = spawnSync) {
  const result = run(
    'docker',
    [
      'exec',
      '-i',
      id,
      'node',
      '-e',
      'const expected=JSON.parse(require("node:fs").readFileSync(0,"utf8"));process.exit(Object.entries(expected).every(([key,value])=>(process.env[key]??null)===value)?0:1)',
    ],
    {
      input: JSON.stringify(expected),
      shell: false,
      timeout: 15000,
      stdio: ['pipe', 'ignore', 'ignore'],
    },
  );
  if (result.error || result.status !== 0)
    throw new Error('Running runtime configuration does not match the selected test file.');
}
