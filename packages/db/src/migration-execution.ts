import { Umzug } from 'umzug';

import type { MigrationMode } from './migration-registry.ts';
import { DatabaseOperationError } from './target.ts';

export const legacyMarkerPrefix = '__pfc_migration_in_progress__:';

// Only for the three historical migrations. Detect recognizable partial DDL
// left by the previous runner before starting another legacy attempt.
export function assertLegacySchemaCheckpoint(
  name: string,
  state: { todos: string | null; categories: string | null; category_code: boolean } | undefined,
): void {
  const expectedTodos = name === '0003-create-todo-categories';
  if (
    !state ||
    state.todos !== (expectedTodos ? 'r' : null) ||
    state.categories !== null ||
    state.category_code !== false
  ) {
    throw new DatabaseOperationError(
      'Legacy schema does not match the pending migration; recovery inspection required.',
    );
  }
}

export async function executeMigrationStep<T>(
  name: string,
  mode: MigrationMode,
  operations: {
    transaction: (run: (transaction: T) => Promise<void>) => Promise<void>;
    prepare: (transaction: T) => Promise<void>;
    mark: (transaction: T) => Promise<void>;
    apply: (transaction?: T) => Promise<void>;
    record: (transaction: T) => Promise<void>;
    finish: (transaction: T) => Promise<void>;
  },
): Promise<void> {
  async function run(apply: () => Promise<void>, record: () => Promise<void>) {
    // One preflight-selected migration per runner. The caller owns persistence
    // and transaction boundaries; Umzug must not independently sync storage.
    const runner = new Umzug({
      migrations: [{ name, up: apply }],
      context: undefined,
      storage: {
        executed: async () => [],
        logMigration: async ({ name: logged }) => {
          if (logged !== name) throw new DatabaseOperationError('Unexpected migration identity.');
          await record();
        },
        unlogMigration: async () => {
          throw new DatabaseOperationError('Automatic migration rollback is disabled.');
        },
      },
      logger: undefined,
    });
    const result = await runner.up();
    if (result.length !== 1 || result[0]?.name !== name) {
      throw new DatabaseOperationError('Unexpected migration execution result.');
    }
  }

  if (mode === 'transactional') {
    await operations.transaction(async (transaction) => {
      await operations.prepare(transaction);
      await run(
        () => operations.apply(transaction),
        () => operations.record(transaction),
      );
    });
    return;
  }

  if (mode !== 'legacy') {
    throw new DatabaseOperationError('Unsupported migration execution mode.');
  }

  // Historical files own their transactions. Persist the blocker before any DDL.
  await operations.transaction(async (transaction) => {
    await operations.prepare(transaction);
    await operations.mark(transaction);
  });
  try {
    await run(
      () => operations.apply(),
      () => operations.transaction(operations.finish),
    );
  } catch {
    throw new DatabaseOperationError(
      'Legacy migration incomplete; stop and inspect the recovery marker and schema.',
    );
  }
}
