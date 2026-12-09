import { lstat, readdir, realpath } from 'node:fs/promises';
import { join } from 'node:path';

import { resolveTargetBackupDirectory } from './backup-directory.ts';
import { DatabaseOperationError, isAllowedLocalDatabaseName } from './target.ts';

const archivePattern =
  /^([a-z0-9_]{1,63})_(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z)_[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.dump$/;

export function parseBackupArchiveName(
  name: string,
  allowProduction = false,
): { source: string; timestamp: string } {
  const match = archivePattern.exec(name);
  if (
    !match ||
    match[0] !== name ||
    !(isAllowedLocalDatabaseName(match[1]) || (allowProduction && match[1] === 'pfc_prod'))
  ) {
    throw new DatabaseOperationError('Expected a canonical backup filename, without a path.');
  }
  const timestamp = match[2];
  const iso = timestamp.replace(/T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/, 'T$1:$2:$3.$4Z');
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== iso) {
    throw new DatabaseOperationError('Invalid backup filename timestamp.');
  }
  return { source: match[1], timestamp };
}

export async function assertRegularBackupFile(file: string): Promise<void> {
  if (!(await lstat(file)).isFile() || (await realpath(file)) !== file) {
    throw new DatabaseOperationError('Backup and evidence must be regular, non-symlink files.');
  }
}

export async function resolveRestoreArchive(name: string, directory?: string): Promise<string> {
  const { source } = parseBackupArchiveName(name);
  const archive = join(await resolveTargetBackupDirectory(source, directory), name);
  await assertRegularBackupFile(archive);
  await assertRegularBackupFile(archive + '.sha256');
  return archive;
}

export async function selectLatestMigrationArchive(
  target: string,
  directory?: string,
): Promise<string> {
  const folder = await resolveTargetBackupDirectory(target, directory);
  const candidates = new Map<string, string>();
  for (const entry of await readdir(folder)) {
    // An incomplete triplet must not allow fallback to an older archive.
    const name = entry.replace(/\.(sha256|migration\.json)$/, '');
    if (!name.startsWith(target + '_') || !name.endsWith('.dump')) continue;
    let parsed: ReturnType<typeof parseBackupArchiveName>;
    try {
      parsed = parseBackupArchiveName(name, target === 'pfc_prod');
    } catch {
      continue;
    }
    if (parsed.source === target) candidates.set(name, parsed.timestamp);
  }

  const ordered = [...candidates].sort((a, b) => (a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : 0));
  if (!ordered.length) {
    throw new DatabaseOperationError('No migration backup found; create a migration backup first.');
  }
  if (ordered[1]?.[1] === ordered[0][1]) {
    throw new DatabaseOperationError('Ambiguous latest backup; migration refused.');
  }
  return join(folder, ordered[0][0]);
}
