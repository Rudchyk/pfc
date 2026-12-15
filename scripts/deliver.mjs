import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isIP } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { releaseApp } from './release-apps.mjs';
import { latestArtifact, verifyArtifact } from './start-linux.mjs';
import { dbArtifact } from './release-storage.mjs';
import { buildInfraArtifact, infraArtifact } from './infra-artifact.mjs';
import { loadContentPackage } from '../packages/db/src/content-package.ts';

const contentArtifact = { name: 'content', artifactName: 'content.json' };
const validPackage = (name) =>
  typeof name === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) && name.length <= 64;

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

export function parseDelivery(args, migration = false, defaults, infra = false, content = false) {
  const options = {};
  for (const arg of args) {
    const match = /^--(app|host|user|port|release|revision|package)=(.+)$/.exec(arg);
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
  if (content) {
    if (
      connection.app !== undefined ||
      connection.release !== undefined ||
      connection.revision !== undefined ||
      !validPackage(connection.package)
    )
      throw new Error('Content delivery requires an explicit package name and only SSH overrides.');
    return { ...connection, kind: contentArtifact.name };
  }
  if (connection.package !== undefined) throw new Error('Only content delivery selects a package.');
  if (infra) {
    if (
      connection.app !== undefined ||
      connection.release !== undefined ||
      (connection.revision !== undefined && !/^[a-f0-9]{40}$/.test(connection.revision))
    )
      throw new Error('Infra delivery accepts only an optional full Git revision.');
    return { ...connection, kind: infraArtifact.name };
  }
  if (connection.revision !== undefined)
    throw new Error('Only infra delivery selects a Git revision.');
  if (migration) {
    if (connection.app !== undefined) throw new Error('DB delivery does not select an app.');
    return { ...connection, kind: dbArtifact.name };
  }
  connection.app = releaseApp(connection.app).name;
  if (connection.app === 'astro') {
    throw new Error(
      'Static delivery is not enabled until the trusted server receiver is upgraded.',
    );
  }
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
  {
    releasesDir = process.env.RELEASES_DIR,
    run = transport,
    migration = false,
    infra = false,
    content = false,
  } = {},
) {
  const options = parseDelivery(args, migration, readDeliveryConfig(root), infra, content);
  if (content) {
    const contentRoot = join(root, 'packages/db/content');
    const pkg = await loadContentPackage(join(contentRoot, options.package), contentRoot);
    if (pkg.manifest.id !== options.package) throw new Error('Content package identity mismatch.');
    const bytes = Buffer.from(JSON.stringify({ manifest: pkg.manifest, data: pkg.rows }) + '\n');
    if (bytes.length > 8 * 1024 * 1024) throw new Error('Content package is too large.');
    const directory = mkdtempSync(join(tmpdir(), 'pfc-content-'));
    try {
      writeFileSync(join(directory, contentArtifact.artifactName), bytes, { mode: 0o600 });
      return transfer(
        options,
        contentArtifact,
        undefined,
        {
          directory,
          digest: createHash('sha256').update(bytes).digest('hex'),
        },
        run,
      );
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }
  const app = infra ? infraArtifact : migration ? dbArtifact : releaseApp(options.app);
  const selected = infra ? undefined : (options.release ?? latestArtifact(root, releasesDir, app));
  const release = infra
    ? buildInfraArtifact(root, options.revision)
    : await verifyArtifact(root, selected, releasesDir, app);
  const name = infra ? release.release : selected;
  try {
    return transfer(options, app, name, release, run);
  } finally {
    release.cleanup?.();
  }
}

function transfer(options, app, name, release, run) {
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
    app.name === 'content'
      ? 'umask 077; mktemp -d "$HOME/pfc-content.XXXXXX"'
      : 'umask 077; mktemp -d "$HOME/pfc-delivery.XXXXXX"',
  ]).trim();
  if (
    !(
      app.name === 'content'
        ? /^\/[a-zA-Z0-9_./-]+\/pfc-content\.[a-zA-Z0-9]{6}$/
        : /^\/[a-zA-Z0-9_./-]+\/pfc-delivery\.[a-zA-Z0-9]{6}$/
    ).test(directory) ||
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
  // Normalize permissions on the target before publishing the receipt. SCP can
  // preserve a group-writable source mode; the installer must not accept that.
  // The receipt is not a signature.
  const metadata = JSON.stringify(
    app.name === 'content'
      ? { kind: app.name, package: options.package, sha256: release.digest }
      : { kind: app.name, release: name, revision: release.revision, sha256: release.digest },
  );
  run('ssh', [
    ...sshOptions,
    options.host,
    `umask 077; set -C; chmod 600 -- '${receipt.archive}' && printf '%s\\n' '${metadata}' > '${directory}/.delivery.json.tmp' && mv '${directory}/.delivery.json.tmp' '${directory}/delivery.json'`,
  ]);
  return receipt;
}

if (import.meta.main) {
  try {
    const args = process.argv.slice(2);
    const migration = args[0] === '--migration';
    const infra = args[0] === '--infra';
    const content = args[0] === '--content';
    console.log(
      JSON.stringify(
        await deliver(
          fileURLToPath(new URL('../', import.meta.url)),
          migration || infra || content ? args.slice(1) : args,
          { migration, infra, content },
        ),
      ),
    );
  } catch (error) {
    console.error(JSON.stringify({ error: error.message }));
    process.exitCode = 1;
  }
}
