import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync,
  createReadStream,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  renameSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const artifactName = 'web-standalone.tar.gz';

function execute(command, args, options) {
  const result = spawnSync(command, args, { ...options, shell: false, encoding: 'utf8' });
  if (result.error || result.status !== 0) {
    throw new Error(`${command} ${args[0]} failed; no release published.`);
  }
  return result.stdout ?? '';
}

function ensureDirectory(path) {
  if (!existsSync(path)) mkdirSync(path);
  if (!lstatSync(path).isDirectory()) {
    throw new Error('Release storage must be a regular directory, not a link or file.');
  }
}

function inside(parent, child) {
  const path = relative(parent, child);
  return path === '' || (!isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep));
}

function assertReleaseLocation(root, path) {
  if (inside(root, path) && !inside(join(root, 'releases'), path)) {
    throw new Error('Release storage inside the repository must be under releases/.');
  }
}

function projectedRealPath(path) {
  // Resolve existing ancestors before creating anything, including symlinked parents.
  if (existsSync(path)) return realpathSync(path);
  const parent = dirname(path);
  return resolve(projectedRealPath(parent), relative(parent, path));
}

function resolveStorage(root, override) {
  const directory = resolve(root, override?.trim() || 'releases');
  assertReleaseLocation(root, directory);
  const canonicalRoot = realpathSync(root);
  assertReleaseLocation(canonicalRoot, projectedRealPath(directory));
  if (!existsSync(directory)) mkdirSync(directory, { recursive: true });
  ensureDirectory(directory);
  const resolved = realpathSync(directory);
  assertReleaseLocation(canonicalRoot, resolved);
  return resolved;
}

function dockerOutput(path) {
  // Buildx --output is a comma-separated list; quote its destination field when needed.
  const field = 'dest=' + path;
  return 'type=local,' + (/[,"]/.test(field) ? '"' + field.replaceAll('"', '""') + '"' : field);
}

async function checksum(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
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

  const releases = resolveStorage(root, releasesDir);
  const web = join(releases, 'web');
  assertReleaseLocation(realpathSync(root), projectedRealPath(web));
  ensureDirectory(web);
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
        ['buildx', 'build', '--platform', 'linux/amd64', '--output', dockerOutput(staging), '-'],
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
