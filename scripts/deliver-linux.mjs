import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { releaseApp } from './release-apps.mjs';
import { latestArtifact, verifyArtifact } from './start-linux.mjs';
import { migrationArtifact } from './release-storage.mjs';

export function parseDelivery(args, migration = false) {
  const options = {};
  for (const arg of args) {
    const match = /^--(app|target|release)=(.+)$/.exec(arg);
    if (!match || Object.hasOwn(options, match[1])) throw new Error('Invalid delivery option.');
    options[match[1]] = match[2];
  }
  options.target ??= 'shared';
  if (!/^[a-zA-Z0-9][a-zA-Z0-9.-]*$/.test(options.target))
    throw new Error('Invalid delivery SSH alias.');
  if (migration) {
    if (options.app !== undefined) throw new Error('Migration delivery does not select an app.');
    return { ...options, kind: migrationArtifact.name };
  }
  options.app = releaseApp(options.app).name;
  return options;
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

export async function deliverLinux(
  root,
  args,
  { releasesDir = process.env.RELEASES_DIR, run = transport, migration = false } = {},
) {
  const options = parseDelivery(args, migration);
  const app = migration ? migrationArtifact : releaseApp(options.app);
  const name = options.release ?? latestArtifact(root, releasesDir, app);
  const release = await verifyArtifact(root, name, releasesDir, app);
  const sshOptions = ['-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes'];
  const directory = run('ssh', [
    ...sshOptions,
    options.target,
    'umask 077; mktemp -d "$HOME/pfc-delivery.XXXXXX"',
  ]).trim();
  if (
    !/^\/[a-zA-Z0-9_./-]+\/pfc-delivery\.[a-zA-Z0-9]{6}$/.test(directory) ||
    directory.split('/').includes('..')
  )
    throw new Error('Invalid remote delivery directory.');
  run('scp', [...sshOptions, './' + app.artifactName, options.target + ':' + directory + '/'], {
    cwd: release.directory,
  });
  return {
    ...options,
    release: name,
    directory,
    archive: directory + '/' + app.artifactName,
    revision: release.revision,
    sha256: release.digest,
  };
}

if (import.meta.main) {
  try {
    const args = process.argv.slice(2);
    const migration = args[0] === '--migration';
    console.log(
      JSON.stringify(
        await deliverLinux(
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
