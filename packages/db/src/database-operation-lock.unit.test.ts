import assert from 'node:assert/strict';
import { test } from 'node:test';

import { runWithDatabaseOperationLock } from './database-operation-lock.ts';

function fixture(acquired: unknown, acquireFailure = false) {
  const events: string[] = [];
  const lock = Symbol('lock transaction');
  return {
    events,
    operations: {
      transaction: async (run: (transaction: symbol) => Promise<string>) => {
        events.push('begin');
        try {
          const result = await run(lock);
          events.push('commit');
          return result;
        } catch (error) {
          events.push('rollback');
          throw error;
        } finally {
          events.push('release');
        }
      },
      tryAcquire: async (transaction: symbol) => {
        assert.equal(transaction, lock);
        events.push('acquire');
        if (acquireFailure) throw new Error('synthetic acquisition failure');
        return acquired;
      },
    },
    run: async () => {
      events.push('work');
      return 'result';
    },
  };
}

test('database operation runs only after lock acquisition and completes before release', async () => {
  const f = fixture(true);
  assert.equal(await runWithDatabaseOperationLock(f.operations, f.run), 'result');
  assert.deepEqual(f.events, ['begin', 'acquire', 'work', 'commit', 'release']);
});

test('busy or malformed lock result prevents all operation work', async () => {
  for (const acquired of [false, undefined, null, 'true', 1]) {
    const f = fixture(acquired);
    await assert.rejects(runWithDatabaseOperationLock(f.operations, f.run), /advisory lock/);
    assert.deepEqual(f.events, ['begin', 'acquire', 'rollback', 'release']);
  }
});

test('lock acquisition failure prevents operation work and releases transaction', async () => {
  const f = fixture(false, true);
  await assert.rejects(
    runWithDatabaseOperationLock(f.operations, f.run),
    /synthetic acquisition failure/,
  );
  assert.deepEqual(f.events, ['begin', 'acquire', 'rollback', 'release']);
});

test('operation failure propagates and releases the lock transaction', async () => {
  const f = fixture(true);
  await assert.rejects(
    runWithDatabaseOperationLock(f.operations, async () => {
      f.events.push('work');
      throw new Error('synthetic operation failure');
    }),
    /synthetic operation failure/,
  );
  assert.deepEqual(f.events, ['begin', 'acquire', 'work', 'rollback', 'release']);
});
