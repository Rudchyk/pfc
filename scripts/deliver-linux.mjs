import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { releaseApp } from './release-apps.mjs';
import { verifyRelease } from './start-linux.mjs';

export function parseDelivery(args) {
  const options = {};
  for (const arg of args) {
    const match = /^--(environment|app|target|release)=(.+)$/.exec(arg);
    if (!match || Object.hasOwn(options, match[1])) throw new Error('Invalid delivery option.');
    options[match[1]] = match[2];
  }
  if (
    !['staging', 'production'].includes(options.environment) ||
    !options.app ||
    !/^[a-zA-Z0-9][a-zA-Z0-9.-]*$/.test(options.target ?? '') ||
    !options.release
  )
    throw new Error('Specify environment, app, SSH alias and exact release.');
  releaseApp(options.app);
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
  { releasesDir = process.env.RELEASES_DIR, run = transport } = {},
) {
  const options = parseDelivery(args);
  const release = await verifyRelease(root, options.release, releasesDir, options.app);
  const app = releaseApp(options.app);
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
    directory,
    archive: directory + '/' + app.artifactName,
    revision: release.revision,
    sha256: release.digest,
  };
}

if (import.meta.main) {
  try {
    console.log(
      JSON.stringify(
        await deliverLinux(fileURLToPath(new URL('../', import.meta.url)), process.argv.slice(2)),
      ),
    );
  } catch (error) {
    console.error(JSON.stringify({ error: error.message }));
    process.exitCode = 1;
  }
}
