import { DatabaseOperationError, requiresMigrationBackup } from './target.ts';

export function validateDatabaseOperationOptions(
  command: string,
  target: string,
  values: { confirm?: string; file?: string; 'for-migration'?: boolean },
): void {
  const migrationBackup = command === 'backup' && values['for-migration'] === true;
  if (values['for-migration'] !== undefined && command !== 'backup') {
    throw new DatabaseOperationError('Unexpected --for-migration option.');
  }
  const confirmed =
    command === 'drop' || command === 'restore' || command === 'migrate' || migrationBackup;
  if (confirmed && values.confirm !== target) {
    throw new DatabaseOperationError('Explicit --confirm matching --db is required.');
  }
  if (!confirmed && values.confirm !== undefined) {
    throw new DatabaseOperationError('Unexpected --confirm option.');
  }
  if (migrationBackup && !requiresMigrationBackup(target)) {
    throw new DatabaseOperationError('Migration backup mode is reserved for the working database.');
  }
  if (
    values.file !== undefined &&
    !(command === 'restore' || (command === 'migrate' && requiresMigrationBackup(target)))
  ) {
    throw new DatabaseOperationError('Unexpected --file option.');
  }
  if (command === 'restore' && !values.file?.trim()) {
    throw new DatabaseOperationError('Explicit --file is required for restore.');
  }
  if (command === 'migrate' && values.file !== undefined && !values.file.trim()) {
    throw new DatabaseOperationError('Explicit --file must not be empty.');
  }
}
