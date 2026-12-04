import { createHash } from 'node:crypto';
import { createReadStream, existsSync, lstatSync, mkdirSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

export const artifactName = 'web-standalone.tar.gz';

export function requireDirectory(path, create = false) {
  if (create && !existsSync(path)) mkdirSync(path);
  if (!existsSync(path) || !lstatSync(path).isDirectory()) {
    throw new Error('Release storage must be an existing regular directory, not a link or file.');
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

export function resolveWebReleaseStorage(root, override, { create = false } = {}) {
  const directory = resolve(root, override?.trim() || 'releases');
  assertReleaseLocation(root, directory);
  const canonicalRoot = realpathSync(root);
  assertReleaseLocation(canonicalRoot, projectedRealPath(directory));
  if (create && !existsSync(directory)) mkdirSync(directory, { recursive: true });
  requireDirectory(directory);
  const resolved = realpathSync(directory);
  assertReleaseLocation(canonicalRoot, resolved);
  const web = join(resolved, 'web');
  assertReleaseLocation(canonicalRoot, projectedRealPath(web));
  requireDirectory(web, create);
  return web;
}

export function csvField(field) {
  return /[," ]/.test(field) ? '"' + field.replaceAll('"', '""') + '"' : field;
}

export async function checksum(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}
