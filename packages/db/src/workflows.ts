import { isDeepStrictEqual } from 'node:util';

import { DatabaseOperationError, requiresMigrationBackup } from './target.ts';

type MigrationStatus = {
  executed: string[];
  pending: string[];
  unknown: string[];
};

export async function runMigrationFlow(
  name: string,
  operations: {
    status: () => Promise<MigrationStatus>;
    verifyBackup: (status: MigrationStatus) => Promise<void>;
    isPristineInitialDatabase?: () => Promise<boolean>;
    apply: () => Promise<number>;
  },
): Promise<number> {
  const before = await operations.status();
  if (before.unknown.length) {
    throw new DatabaseOperationError('Unknown migration ledger entries; migration refused.');
  }
  if (!before.pending.length) return 0;

  if (requiresMigrationBackup(name)) {
    const pristine =
      before.executed.length === 0 && (await operations.isPristineInitialDatabase?.()) === true;
    if (!pristine) await operations.verifyBackup(before);
    if (!isDeepStrictEqual(await operations.status(), before)) {
      throw new DatabaseOperationError('Migration plan changed after backup verification.');
    }
    if (pristine) {
      if ((await operations.isPristineInitialDatabase?.()) !== true) {
        throw new DatabaseOperationError(
          'Initial database is no longer pristine; migration refused.',
        );
      }
      console.error('Verified pristine initial database; migration backup not required.');
    }
  }

  const applied = await operations.apply();
  const after = await operations.status();
  if (after.pending.length || after.unknown.length) {
    throw new DatabaseOperationError('Migration verification failed; inspect migration status.');
  }
  return applied;
}

export async function runCloneFlow(operations: {
  preflight: () => Promise<void>;
  backupAndVerify: () => Promise<string>;
  create: () => Promise<void>;
  restore: (archive: string) => Promise<void>;
}): Promise<string> {
  await operations.preflight();
  const archive = await operations.backupAndVerify();
  try {
    await operations.create();
    await operations.restore(archive);
  } catch {
    // Never delete a database automatically after a failed clone.
    throw new DatabaseOperationError(
      'Clone did not complete. Inspect the target before any retry; the source backup is retained.',
    );
  }
  return archive;
}
