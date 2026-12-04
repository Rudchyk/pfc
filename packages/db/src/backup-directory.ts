import { mkdir, realpath, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { DatabaseOperationError } from './target.ts';

export const repositoryRoot = fileURLToPath(new URL('../../../', import.meta.url));

export function resolveBackupDirectory(override?: string, root = repositoryRoot): string {
  return resolve(root, override?.trim() || 'packages/db/backups');
}

function inside(parent: string, child: string): boolean {
  const path = relative(parent, child);
  return path === '' || (!isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep));
}

function assertBackupLocation(root: string, path: string): void {
  if (inside(root, path) && !inside(resolve(root, 'packages/db/backups'), path)) {
    throw new DatabaseOperationError(
      'Backup storage inside the repository must be under packages/db/backups.',
    );
  }
}

export async function resolveTargetBackupDirectory(
  targetName: string,
  override?: string,
  { create = false, root = repositoryRoot }: { create?: boolean; root?: string } = {},
): Promise<string> {
  const canonicalRoot = await realpath(root);
  const directory = resolveBackupDirectory(override, root);
  // Validate both the configured path and the resolved storage. Verification never creates it.
  assertBackupLocation(root, directory);
  if (create) await mkdir(directory, { recursive: true, mode: 0o700 });
  const resolved = await realpath(directory);
  assertBackupLocation(canonicalRoot, resolved);
  if (!(await stat(resolved)).isDirectory()) {
    throw new DatabaseOperationError('Backup storage must be a directory.');
  }

  // The caller has already validated the database target name.
  const subdirectory = join(resolved, targetName);
  if (create) await mkdir(subdirectory, { recursive: true, mode: 0o700 });
  const destination = await realpath(subdirectory);
  if (!inside(resolved, destination)) {
    throw new DatabaseOperationError('Backup directory redirects outside the configured storage.');
  }
  if (destination !== subdirectory) {
    throw new DatabaseOperationError(
      'Backup target directory must not redirect to another directory.',
    );
  }
  assertBackupLocation(canonicalRoot, destination);
  if (!(await stat(destination)).isDirectory()) {
    throw new DatabaseOperationError('Backup target must be a directory.');
  }
  return destination;
}
