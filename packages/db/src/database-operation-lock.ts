import { QueryTypes, type Sequelize, type Transaction } from 'sequelize';

import { DatabaseOperationError } from './target.ts';

// PostgreSQL advisory locks are scoped to the connected database.
// Retain the key already used by the integration runner in #13.
const lockSql = 'SELECT pg_try_advisory_xact_lock(741319, 13) AS acquired';

export async function runWithDatabaseOperationLock<T, Lock>(
  operations: {
    transaction: (run: (lock: Lock) => Promise<T>) => Promise<T>;
    tryAcquire: (lock: Lock) => Promise<unknown>;
  },
  run: () => Promise<T>,
): Promise<T> {
  return operations.transaction(async (lock) => {
    if ((await operations.tryAcquire(lock)) !== true) {
      throw new DatabaseOperationError('Another database operation holds the advisory lock.');
    }
    return run();
  });
}

export async function withDatabaseOperationLock<T>(
  database: Sequelize,
  run: () => Promise<T>,
): Promise<T> {
  // Hold the transaction-scoped lock on a dedicated pooled connection.
  // Operations use their own transactions and must finish before this one ends.
  // This coordinates cooperating runners only; stop all other writers separately.
  return runWithDatabaseOperationLock<T, Transaction>(
    {
      transaction: (callback) => database.transaction(callback),
      tryAcquire: async (transaction) => {
        const rows = await database.query<{ acquired: boolean }>(lockSql, {
          type: QueryTypes.SELECT,
          transaction,
        });
        return rows[0]?.acquired;
      },
    },
    run,
  );
}
