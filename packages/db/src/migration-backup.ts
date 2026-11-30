import { lstat, readFile, realpath, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

import { QueryTypes, type Sequelize } from 'sequelize';

import { backup, resolveBackupDirectory, verifyBackup } from './backup.ts';
import { withDatabaseOperationLock } from './database-operation-lock.ts';
import type { MigrationStatus } from './migration-ledger.ts';
import { getVerifiedMigrations } from './migration-registry.ts';
import {
  assertIdentity,
  DatabaseOperationError,
  type DatabaseIdentity,
  type DatabaseTarget,
} from './target.ts';

export const migrationBackupMaxAgeMs = 30 * 60 * 1000;

type Snapshot = {
  identity: DatabaseIdentity & { oid: string; serverStarted: string };
  status: MigrationStatus;
  registry: { name: string; sha256: string }[];
};

type Evidence = {
  version: 1;
  archive: string;
  checksum: string;
  startedAt: number;
  snapshot: Snapshot;
};

export function validateMigrationBackupEvidence(
  evidence: unknown,
  expected: Omit<Evidence, 'version' | 'startedAt'>,
  now: number,
): void {
  if (!evidence || typeof evidence !== 'object') {
    throw new DatabaseOperationError('Missing or invalid migration backup evidence.');
  }
  const candidate = evidence as Partial<Evidence>;
  if (
    candidate.version !== 1 ||
    candidate.archive !== expected.archive ||
    candidate.checksum !== expected.checksum ||
    !isDeepStrictEqual(candidate.snapshot, expected.snapshot)
  ) {
    throw new DatabaseOperationError(
      'Migration backup evidence does not match the archive or target.',
    );
  }
  const started = candidate.startedAt;
  if (
    typeof started !== 'number' ||
    !Number.isSafeInteger(started) ||
    !Number.isSafeInteger(now) ||
    started > now ||
    now - started > migrationBackupMaxAgeMs
  ) {
    throw new DatabaseOperationError('Migration backup is stale or has an invalid timestamp.');
  }
}

async function snapshot(
  database: Sequelize,
  target: DatabaseTarget,
  status: MigrationStatus,
): Promise<Snapshot> {
  const rows = await database.query<Snapshot['identity']>(
    `SELECT current_database() AS database, current_user AS username,
      session_user AS session_username, host(inet_server_addr()) AS address,
      inet_server_port() AS port,
      (SELECT oid::text FROM pg_catalog.pg_database WHERE datname = current_database()) AS oid,
      extract(epoch FROM pg_postmaster_start_time())::text AS "serverStarted"`,
    { type: QueryTypes.SELECT },
  );
  const identity = rows[0];
  assertIdentity(target, identity);
  if (!identity?.oid || !identity.serverStarted) {
    throw new DatabaseOperationError('Could not verify migration backup target identity.');
  }
  return {
    identity,
    status,
    registry: getVerifiedMigrations().map(({ name, sha256 }) => ({ name, sha256 })),
  };
}

async function archiveChecksum(archive: string): Promise<string> {
  await verifyBackup(archive);
  const checksum = (await readFile(archive + '.sha256', 'utf8')).trim();
  if (!/^[a-f0-9]{64} {2}/.test(checksum)) {
    throw new DatabaseOperationError('Invalid migration backup checksum.');
  }
  return checksum;
}

export async function createMigrationBackup(
  database: Sequelize,
  target: DatabaseTarget,
  readStatus: () => Promise<MigrationStatus>,
  directory?: string,
): Promise<string> {
  return withDatabaseOperationLock(database, async () => {
    const before = await snapshot(database, target, await readStatus());
    if (!before.status.pending.length || before.status.unknown.length) {
      throw new DatabaseOperationError('Migration backup requires a valid pending migration plan.');
    }
    const startedAt = Date.now();
    const archive = await backup(target, directory);
    const checksum = await archiveChecksum(archive);
    const after = await snapshot(database, target, await readStatus());
    if (!isDeepStrictEqual(before, after)) {
      throw new DatabaseOperationError(
        'Migration backup target or plan changed; archive retained.',
      );
    }
    const evidence: Evidence = {
      version: 1,
      archive: basename(archive),
      checksum,
      startedAt,
      snapshot: before,
    };
    validateMigrationBackupEvidence(evidence, evidence, Date.now());
    await writeFile(archive + '.migration.json', JSON.stringify(evidence, null, 2) + '\n', {
      flag: 'wx',
      mode: 0o600,
    });
    return archive;
  });
}

export async function verifyMigrationBackup(
  database: Sequelize,
  target: DatabaseTarget,
  status: MigrationStatus,
  file: string | undefined,
  directory?: string,
): Promise<void> {
  if (!file?.trim()) {
    throw new DatabaseOperationError(
      'Explicit --file naming a verified migration backup is required.',
    );
  }
  try {
    const archive = resolve(fileURLToPath(new URL('../../../', import.meta.url)), file);
    const expectedDirectory = await realpath(join(resolveBackupDirectory(directory), target.name));
    if (
      (await realpath(archive)) !== archive ||
      (await realpath(archive + '.sha256')) !== archive + '.sha256' ||
      (await realpath(archive + '.migration.json')) !== archive + '.migration.json' ||
      dirname(archive) !== expectedDirectory ||
      !basename(archive).startsWith(target.name + '_') ||
      !archive.endsWith('.dump')
    ) {
      throw new DatabaseOperationError(
        'Migration backup must be in the exact target backup directory.',
      );
    }
    for (const path of [archive, archive + '.sha256', archive + '.migration.json']) {
      if (!(await lstat(path)).isFile()) {
        throw new DatabaseOperationError(
          'Migration backup requires regular archive and evidence files.',
        );
      }
    }
    const checksum = await archiveChecksum(archive);
    const evidence: unknown = JSON.parse(await readFile(archive + '.migration.json', 'utf8'));
    validateMigrationBackupEvidence(
      evidence,
      { archive: basename(archive), checksum, snapshot: await snapshot(database, target, status) },
      Date.now(),
    );
  } catch (error) {
    if (error instanceof DatabaseOperationError) throw error;
    throw new DatabaseOperationError('Could not verify named migration backup; migration refused.');
  }
}
