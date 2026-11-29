import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { chmod, mkdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { QueryTypes, type Sequelize } from 'sequelize';

import { DatabaseOperationError, type DatabaseTarget } from './target.ts';

const repositoryRoot = fileURLToPath(new URL('../../../', import.meta.url));
const defaultDir = resolve(repositoryRoot, 'packages/db/backups');

export function resolveBackupDirectory(override?: string): string {
  return resolve(repositoryRoot, override?.trim() || defaultDir);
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

function runTool(tool: 'pg_dump' | 'pg_restore', target: DatabaseTarget, args: string[]): void {
  // Do not inherit libpq routing or session overrides and do not put passwords in argv.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('PG')),
  );
  env.PGPASSWORD = target.password;

  const result = spawnSync(
    tool,
    [
      '-h',
      target.host,
      '-p',
      String(target.port),
      '-U',
      target.user,
      '-d',
      target.name,
      '-w',
      ...args,
    ],
    { env, shell: false, stdio: 'ignore', windowsHide: true },
  );

  if (result.error || result.status !== 0) {
    throw new DatabaseOperationError(
      tool + ' failed; verify the PostgreSQL client tools and target permissions.',
    );
  }
}

async function sha256(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

export async function backup(target: DatabaseTarget, override?: string): Promise<string> {
  const root = await realpath(repositoryRoot);
  const directory = resolveBackupDirectory(override);
  assertBackupLocation(repositoryRoot, directory);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const resolved = await realpath(directory);
  assertBackupLocation(root, resolved);

  const subdirectory = join(resolved, target.name);
  await mkdir(subdirectory, { recursive: true, mode: 0o700 });
  const destination = await realpath(subdirectory);
  if (!inside(resolved, destination)) {
    throw new DatabaseOperationError('Backup directory redirects outside the configured storage.');
  }
  assertBackupLocation(root, destination);

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = join(destination, target.name + '_' + timestamp + '_' + randomUUID() + '.dump');
  const checksum = file + '.sha256';

  try {
    runTool('pg_dump', target, ['--format=custom', '--file', file]);
    if (!(await stat(file)).size) throw new DatabaseOperationError('Empty backup archive.');
    await chmod(file, 0o600);
    await writeFile(checksum, (await sha256(file)) + '  ' + basename(file) + '\n', {
      flag: 'wx',
      mode: 0o600,
    });
    return file;
  } catch (error) {
    await rm(file, { force: true });
    await rm(checksum, { force: true });
    throw error;
  }
}

export async function verifyBackup(file: string): Promise<string> {
  const archive = resolve(repositoryRoot, file);
  const expected = (await readFile(archive + '.sha256', 'utf8')).trim();
  if (
    !(await stat(archive)).isFile() ||
    expected !== (await sha256(archive)) + '  ' + basename(archive)
  ) {
    throw new DatabaseOperationError('Backup checksum mismatch.');
  }
  return archive;
}

export async function restore(
  database: Sequelize,
  target: DatabaseTarget,
  file: string,
): Promise<void> {
  const archive = await verifyBackup(file);
  const rows = await database.query<{ occupied: boolean }>(
    `SELECT
      EXISTS (
        SELECT 1 FROM pg_namespace
        WHERE nspname NOT IN ('public', 'information_schema') AND left(nspname, 3) <> 'pg_'
      ) OR EXISTS (
        SELECT 1 FROM pg_depend
        WHERE refclassid = 'pg_namespace'::regclass
          AND refobjid = to_regnamespace('public')
      ) OR EXISTS (
        SELECT 1 FROM pg_extension WHERE extname <> 'plpgsql'
      ) OR EXISTS (SELECT 1 FROM pg_largeobject_metadata)
        OR EXISTS (SELECT 1 FROM pg_event_trigger)
        OR EXISTS (SELECT 1 FROM pg_publication)
        OR EXISTS (SELECT 1 FROM pg_foreign_server)
        OR EXISTS (SELECT 1 FROM pg_foreign_data_wrapper)
      AS occupied`,
    { type: QueryTypes.SELECT },
  );
  if (rows[0]?.occupied !== false) {
    throw new DatabaseOperationError('Restore requires an empty target database.');
  }

  runTool('pg_restore', target, [
    '--single-transaction',
    '--exit-on-error',
    '--no-owner',
    '--no-privileges',
    archive,
  ]);
}
