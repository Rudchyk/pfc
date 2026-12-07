import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { releaseApp } from './release-apps.mjs';
import { latestArtifact, verifyArtifact } from './start-linux.mjs';
import { dbArtifact } from './release-storage.mjs';

function validateConnection({ host, user, port }) {
  // Permit plain DNS/SSH aliases, IPv4 and IPv6, not SSH option strings or URI syntax.
  if (
    typeof host !== 'string' ||
    host.trim() !== host ||
    (!isIP(host) && !/^[a-zA-Z0-9][a-zA-Z0-9.-]{0,252}$/.test(host))
  )
    throw new Error('Invalid delivery host.');
  if (
    user !== undefined &&
    (typeof user !== 'string' ||
      user.trim() !== user ||
      !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}$/.test(user))
  )
    throw new Error('Invalid SSH user.');
  if (
    port !== undefined &&
    (!['string', 'number'].includes(typeof port) ||
      String(port).trim() !== String(port) ||
      !/^[1-9][0-9]{0,4}$/.test(String(port)) ||
      Number(port) > 65535)
  )
    throw new Error('Invalid SSH port.');
}

export function readDeliveryConfig(root) {
  const config = JSON.parse(readFileSync(join(root, 'delivery.config.json'), 'utf8'));
  if (
    !config ||
    typeof config !== 'object' ||
    Array.isArray(config) ||
    Object.keys(config).some((key) => !['host', 'user', 'port'].includes(key))
  )
    throw new Error('Invalid delivery configuration.');
  validateConnection(config);
  return config;
}

export function parseDelivery(args, migration = false, defaults) {
  const options = {};
  for (const arg of args) {
    const match = /^--(app|host|user|port|release)=(.+)$/.exec(arg);
    if (!match || Object.hasOwn(options, match[1])) throw new Error('Invalid delivery option.');
    options[match[1]] = match[2];
  }
  // Never inherit a project's user/port when targeting a different host.
  const connection =
    options.host === undefined || options.host === defaults.host
      ? { ...defaults, ...options }
      : options;
  validateConnection(connection);
  if (connection.port !== undefined) connection.port = Number(connection.port);
  if (migration) {
    if (connection.app !== undefined) throw new Error('DB delivery does not select an app.');
    return { ...connection, kind: dbArtifact.name };
  }
  connection.app = releaseApp(connection.app).name;
  return connection;
}

function transport(command, args, options = {}) {
  const result = spawnSync(command, args, {
    ...options,
    encoding: 'utf8',
    shell: false,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  if (result.error || result.status !== 0) throw new Error(command + ' transport failed.');
  return result.stdout;
}

export async function deliver(
  root,
  args,
  { releasesDir = process.env.RELEASES_DIR, run = transport, migration = false } = {},
) {
  const options = parseDelivery(args, migration, readDeliveryConfig(root));
  const app = migration ? dbArtifact : releaseApp(options.app);
  const name = options.release ?? latestArtifact(root, releasesDir, app);
  const release = await verifyArtifact(root, name, releasesDir, app);
  const sshOptions = [
    '-o',
    'BatchMode=yes',
    '-o',
    'StrictHostKeyChecking=yes',
    ...(options.user === undefined ? [] : ['-o', 'User=' + options.user]),
    ...(options.port === undefined ? [] : ['-o', 'Port=' + options.port]),
  ];
  const scpHost = isIP(options.host) === 6 ? '[' + options.host + ']' : options.host;
  const directory = run('ssh', [
    ...sshOptions,
    options.host,
    'umask 077; mktemp -d "$HOME/pfc-delivery.XXXXXX"',
  ]).trim();
  if (
    !/^\/[a-zA-Z0-9_./-]+\/pfc-delivery\.[a-zA-Z0-9]{6}$/.test(directory) ||
    directory.split('/').includes('..')
  )
    throw new Error('Invalid remote delivery directory.');
  run('scp', [...sshOptions, './' + app.artifactName, scpHost + ':' + directory + '/'], {
    cwd: release.directory,
  });
  const receipt = {
    ...options,
    release: name,
    directory,
    archive: directory + '/' + app.artifactName,
    revision: release.revision,
    sha256: release.digest,
  };
  // Publish only after the transfer completes. The receipt is not a signature.
  const metadata = JSON.stringify({
    kind: migration ? 'db-toolkit' : app.name,
    release: name,
    revision: release.revision,
    sha256: release.digest,
  });
  run('ssh', [
    ...sshOptions,
    options.host,
    `umask 077; set -C; printf '%s\\n' '${metadata}' > '${directory}/.delivery.json.tmp' && mv '${directory}/.delivery.json.tmp' '${directory}/delivery.json'`,
  ]);
  return receipt;
}

if (import.meta.main) {
  try {
    const args = process.argv.slice(2);
    const migration = args[0] === '--migration';
    console.log(
      JSON.stringify(
        await deliver(
          fileURLToPath(new URL('../', import.meta.url)),
          migration ? args.slice(1) : args,
          { migration },
        ),
      ),
    );
  } catch (error) {
    console.error(JSON.stringify({ error: error.message }));
    process.exitCode = 1;
  }
}
