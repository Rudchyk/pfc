import { spawnSync } from 'node:child_process';
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  openSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { artifactName, checksum, csvField, resolveWebReleaseStorage } from './release-storage.mjs';

function execute(command, args, options) {
  const result = spawnSync(command, args, { ...options, shell: false, encoding: 'utf8' });
  if (result.error || result.status !== 0) {
    throw new Error(`${command} ${args[0]} failed; no release published.`);
  }
  return result.stdout ?? '';
}

export async function buildLinux(
  root,
  { run = execute, now = () => new Date(), releasesDir = process.env.RELEASES_DIR } = {},
) {
  const capture = { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] };
  if (run('git', ['status', '--porcelain', '--untracked-files=all'], capture).trim()) {
    throw new Error('Commit or otherwise resolve checkout changes before building a release.');
  }
  const revision = run('git', ['rev-parse', 'HEAD'], capture).trim();
  if (!/^[a-f0-9]{40}$/.test(revision)) throw new Error('Cannot identify the source revision.');
  if (run('git', ['ls-files', '--', 'releases'], capture).trim()) {
    throw new Error('Release storage must not contain tracked files.');
  }

  const web = resolveWebReleaseStorage(root, releasesDir, { create: true });
  const name = `${now().toISOString().replaceAll(':', '-').replace('.', '-')}_${revision.slice(0, 12)}`;
  const destination = join(web, name);
  if (existsSync(destination)) throw new Error('Release directory already exists.');

  const temporary = mkdtempSync(join(tmpdir(), 'linux-build-'));
  let staging;
  try {
    staging = mkdtempSync(join(web, '.pending-'));
    const context = join(temporary, 'source.tar');
    run('git', ['archive', '--format=tar', `--output=${context}`, revision], {
      cwd: root,
      stdio: 'inherit',
    });
    const input = openSync(context, 'r');
    try {
      run(
        'docker',
        [
          'buildx',
          'build',
          '--platform',
          'linux/amd64',
          '--output',
          'type=local,' + csvField('dest=' + staging),
          '-',
        ],
        { cwd: root, stdio: [input, 'inherit', 'inherit'] },
      );
    } finally {
      closeSync(input);
    }

    const artifact = join(staging, artifactName);
    const info = lstatSync(artifact);
    if (!info.isFile() || info.size === 0) throw new Error('Missing or invalid Linux artifact.');
    const digest = await checksum(artifact);
    writeFileSync(join(staging, `${artifactName}.sha256`), `${digest}  ${artifactName}\n`, {
      flag: 'wx',
    });
    writeFileSync(join(staging, 'revision.txt'), `${revision}\n`, { flag: 'wx' });
    if (existsSync(destination)) throw new Error('Release directory already exists.');
    renameSync(staging, destination);
    staging = undefined;
    return destination;
  } finally {
    // Only remove unpublished temporary output created by this invocation.
    if (staging) rmSync(staging, { recursive: true, force: true });
    rmSync(temporary, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  try {
    if (process.argv.length !== 2) throw new Error('Usage: pnpm build:linux');
    const destination = await buildLinux(fileURLToPath(new URL('../', import.meta.url)));
    console.log(`[PASS] Linux release: ${destination}`);
  } catch (error) {
    console.error('[FAIL] ' + error.message);
    process.exitCode = 1;
  }
}
