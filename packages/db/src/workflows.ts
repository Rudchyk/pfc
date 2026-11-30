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
    verifyNamedBackup: (status: MigrationStatus) => Promise<void>;
    apply: () => Promise<number>;
  },
): Promise<number> {
  const before = await operations.status();
  if (before.unknown.length) {
    throw new DatabaseOperationError('Unknown migration ledger entries; migration refused.');
  }
  if (!before.pending.length) return 0;

  if (requiresMigrationBackup(name)) {
    await operations.verifyNamedBackup(before);
    if (!isDeepStrictEqual(await operations.status(), before)) {
      throw new DatabaseOperationError('Migration plan changed after backup verification.');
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
