import { spawnSync } from 'node:child_process';
import { lstat, mkdir, mkdtemp, readdir, link, rm, realpath, open } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { backup, verifyBackup } from './backup.ts';
import { parseBackupArchiveName } from './backup-archive.ts';
import { resolveTargetBackupDirectory } from './backup-directory.ts';
import { DatabaseOperationError, type DatabaseTarget } from './target.ts';

const retentionMs = 14 * 24 * 60 * 60 * 1000;

// Regular backup storage is independent of the migration evidence directory.
export async function regularFolder(root: string, db: string, create = false) {
  const folder = join(root, 'regular');
  if (create) await mkdir(folder, { recursive: true, mode: 0o700 });
  const info = await lstat(folder);
  if (
    !info.isDirectory() ||
    (await realpath(folder)) !== folder ||
    (info.mode & 0o777) !== 0o700 ||
    info.uid !== process.getuid?.()
  )
    throw new DatabaseOperationError('Unsafe regular backup directory.');
  const destination = await resolveTargetBackupDirectory(db, folder, { create });
  const targetInfo = await lstat(destination);
  if (targetInfo.uid !== process.getuid?.() || (targetInfo.mode & 0o777) !== 0o700)
    throw new DatabaseOperationError('Unsafe regular backup target directory.');
  return destination;
}

export function verifyCatalog(file: string) {
  const result = spawnSync('pg_restore', ['--list', file], {
    env: { PATH: '/usr/bin:/bin', LANG: 'C.UTF-8' },
    stdio: 'ignore',
  });
  if (result.status !== 0) throw new DatabaseOperationError('Backup catalog verification failed.');
}

export async function regularArchive(root: string, db: string, name: string) {
  if (parseBackupArchiveName(name, db === 'pfc_prod').source !== db)
    throw new DatabaseOperationError('Backup source must match the selected database.');
  const file = join(await regularFolder(root, db), name);
  for (const path of [file, file + '.sha256']) {
    const info = await lstat(path);
    if (
      !info.isFile() ||
      info.uid !== process.getuid?.() ||
      (info.mode & 0o777) !== 0o600 ||
      info.nlink !== 1
    )
      throw new DatabaseOperationError('Unsafe regular backup file.');
  }
  await verifyBackup(file);
  verifyCatalog(file);
  return file;
}

export async function listRegular(root: string, db: string) {
  let folder: string;
  try {
    folder = await regularFolder(root, db);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const names = new Set<string>();
  for (const entry of await readdir(folder)) {
    const name = entry.replace(/\.sha256$/, '');
    if (!name.endsWith('.dump')) continue;
    if (parseBackupArchiveName(name, db === 'pfc_prod').source !== db)
      throw new DatabaseOperationError('Unexpected backup source in regular storage.');
    names.add(name);
  }
  const result = [];
  for (const name of [...names].sort().reverse()) {
    const file = await regularArchive(root, db, name);
    result.push({
      name,
      bytes: (await lstat(file)).size,
      timestamp: parseBackupArchiveName(name, db === 'pfc_prod').timestamp,
    });
  }
  return result;
}

export async function createRegular(target: DatabaseTarget, root: string) {
  const folder = await regularFolder(root, target.name, true);
  const temporary = await mkdtemp(join(folder, '.backup-'));
  try {
    const archive = await backup(target, temporary);
    await verifyBackup(archive);
    verifyCatalog(archive);
    const output = join(folder, basename(archive));
    // Publish the checksum last; an interrupted pair fails closed on listing.
    for (const path of [archive, archive + '.sha256']) {
      const handle = await open(path, 'r');
      try {
        await handle.sync();
      } finally {
        await handle.close();
      }
    }
    await link(archive, output);
    await link(archive + '.sha256', output + '.sha256');
    const directory = await open(folder, 'r');
    try {
      await directory.sync();
    } finally {
      await directory.close();
    }
    return basename(output);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

export function retentionCandidates(names: string[], now = Date.now()) {
  const sorted = [...names].sort().reverse();
  // Always retain the newest verified backup, even after prolonged downtime.
  return sorted.slice(1).filter((name) => {
    const { timestamp } = parseBackupArchiveName(name, true);
    const iso = timestamp.replace(/T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/, 'T$1:$2:$3.$4Z');
    return now - Date.parse(iso) > retentionMs;
  });
}

export async function retainRegular(root: string, db: string, apply: boolean) {
  if (db !== 'pfc_prod') throw new DatabaseOperationError('Retention is production-only.');
  const names = retentionCandidates((await listRegular(root, db)).map((entry) => entry.name));
  if (apply) {
    const folder = await regularFolder(root, db);
    for (const name of names) {
      const file = join(folder, name);
      await rm(file);
      await rm(file + '.sha256');
    }
  }
  return names;
}
