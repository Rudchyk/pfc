import { basename } from 'node:path';
import { parseArgs } from 'node:util';

import { resolveRestoreArchive } from '../src/backup-archive.ts';
import { backup, restore } from '../src/backup.ts';
import { cloneBranchDatabase } from '../src/clone.ts';
import { withDatabaseOperationLock } from '../src/database-operation-lock.ts';
import { validateDatabaseOperationOptions } from '../src/database-operation-options.ts';
import { createMigrationBackup } from '../src/migration-backup.ts';
import { migrate, migrationStatus } from '../src/migrations.ts';
import { createLocalDatabase, withVerifiedDatabase } from '../src/operations.ts';
import {
  DatabaseOperationError,
  maintenanceTarget,
  resolveLocalCreationTarget,
  resolveLocalTarget,
} from '../src/target.ts';

async function main(): Promise<void> {
  const { values, positionals, tokens } = parseArgs({
    options: {
      db: { type: 'string' },
      confirm: { type: 'string' },
      file: { type: 'string' },
      branch: { type: 'string' },
      'for-migration': { type: 'boolean' },
    },
    allowPositionals: true,
    strict: true,
    tokens: true,
  });
  const seen = new Set<string>();
  for (const token of tokens) {
    if (token.kind !== 'option') continue;
    if (seen.has(token.name)) throw new DatabaseOperationError('Repeated operation option.');
    seen.add(token.name);
  }
  const [command] = positionals;
  if (
    positionals.length !== 1 ||
    !['create', 'drop', 'status', 'migrate', 'backup', 'restore', 'clone'].includes(command)
  ) {
    throw new DatabaseOperationError(
      'Expected create, drop, status, migrate, backup, restore or clone.',
    );
  }

  if (command === 'clone') {
    if (
      values.db !== undefined ||
      values.confirm !== undefined ||
      values.file !== undefined ||
      values['for-migration'] !== undefined
    ) {
      throw new DatabaseOperationError('Clone accepts only --branch.');
    }
    const result = await cloneBranchDatabase(values.branch, process.env);
    console.log('[PASS] clone: ' + result.name);
    return;
  }
  if (values.branch !== undefined) {
    throw new DatabaseOperationError('Unexpected --branch option.');
  }

  const target =
    command === 'create'
      ? resolveLocalCreationTarget(values.db, process.env)
      : resolveLocalTarget(values.db, process.env);
  validateDatabaseOperationOptions(command, target.name, values);

  const restoreArchive =
    command === 'restore' && values.file
      ? await resolveRestoreArchive(values.file, process.env.DATABASE_BACKUP_DIR)
      : undefined;

  if (command === 'create') {
    await createLocalDatabase(target);
  } else if (command === 'drop') {
    await withVerifiedDatabase(target, async () => {});
    // No IF EXISTS, FORCE, implicit drop or automatic recreation.
    await withVerifiedDatabase(maintenanceTarget(target), async (database) => {
      await database.query('DROP DATABASE "' + target.name + '"');
    });
  } else {
    await withVerifiedDatabase(target, async (database) => {
      if (command === 'status')
        console.log(JSON.stringify(await migrationStatus(database), null, 2));
      if (command === 'migrate') {
        const applied = await migrate(database, target, process.env.DATABASE_BACKUP_DIR);
        console.log('Applied migrations: ' + applied);
      }
      if (command === 'backup') {
        const directory = process.env.DATABASE_BACKUP_DIR;
        const archive = values['for-migration']
          ? await createMigrationBackup(
              database,
              target,
              () => migrationStatus(database),
              directory,
            )
          : await withDatabaseOperationLock(database, () => backup(target, directory));
        console.log(basename(archive));
      }
      if (restoreArchive) await restore(database, target, restoreArchive);
    });
  }

  console.log('[PASS] ' + command + ': ' + target.name);
}

try {
  await main();
} catch (error) {
  // Driver/SQL/tool errors may contain credentials or data; do not print them.
  console.error(
    '[FAIL] ' +
      (error instanceof DatabaseOperationError
        ? error.message
        : 'Database operation failed; check arguments, configuration and local PostgreSQL.'),
  );
  process.exitCode = 1;
}
