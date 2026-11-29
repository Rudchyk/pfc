import { parseArgs } from 'node:util';

import { backup, restore } from '../src/backup.ts';
import { cloneBranchDatabase } from '../src/clone.ts';
import { migrate, migrationStatus } from '../src/migrations.ts';
import { createLocalDatabase, withVerifiedDatabase } from '../src/operations.ts';
import { DatabaseOperationError, maintenanceTarget, resolveLocalTarget } from '../src/target.ts';

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    options: {
      db: { type: 'string' },
      confirm: { type: 'string' },
      file: { type: 'string' },
      branch: { type: 'string' },
    },
    allowPositionals: true,
    strict: true,
  });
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
    if (values.db !== undefined || values.confirm !== undefined || values.file !== undefined) {
      throw new DatabaseOperationError('Clone accepts only --branch.');
    }
    const result = await cloneBranchDatabase(values.branch, process.env);
    console.log('[PASS] clone: ' + result.name);
    return;
  }
  if (values.branch !== undefined) {
    throw new DatabaseOperationError('Unexpected --branch option.');
  }

  const target = resolveLocalTarget(values.db, process.env);
  const destructive = command === 'drop' || command === 'restore';
  if (destructive && values.confirm !== target.name) {
    throw new DatabaseOperationError('Explicit --confirm matching --db is required.');
  }
  if (
    (!destructive && values.confirm !== undefined) ||
    (command !== 'restore' && values.file !== undefined)
  ) {
    throw new DatabaseOperationError('Unexpected operation option.');
  }
  if (command === 'restore' && !values.file?.trim()) {
    throw new DatabaseOperationError('Explicit --file is required for restore.');
  }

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
      if (command === 'backup') console.log(await backup(target, process.env.DATABASE_BACKUP_DIR));
      if (command === 'restore' && values.file) await restore(database, target, values.file);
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
