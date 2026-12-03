import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  assertLegacySchemaCheckpoint,
  executeMigrationStep,
  legacyMarkerPrefix,
} from './migration-execution.ts';
import { validateMigrationLedger } from './migration-ledger.ts';

const name = '0001-baseline';

function fixture(failure?: string) {
  const events: string[] = [];
  const persisted = new Set<string>();
  type Tx = Set<string>;
  function step(event: string) {
    events.push(event);
    if (event === failure) throw new Error('synthetic failure');
  }
  return {
    events,
    persisted,
    operations: {
      transaction: async (run: (transaction: Tx) => Promise<void>) => {
        const transaction = new Set(persisted);
        events.push('begin');
        try {
          await run(transaction);
          step('commit');
          persisted.clear();
          for (const value of transaction) persisted.add(value);
        } catch (error) {
          events.push('rollback');
          throw error;
        }
      },
      prepare: async () => {
        step('prepare');
      },
      mark: async (transaction: Tx) => {
        step('mark');
        transaction.add(legacyMarkerPrefix + name);
      },
      apply: async (transaction?: Tx) => {
        step('apply');
        (transaction ?? persisted).add('schema');
      },
      record: async (transaction: Tx) => {
        step('record');
        transaction.add(name);
      },
      finish: async (transaction: Tx) => {
        step('finish');
        assert.equal(transaction.delete(legacyMarkerPrefix + name), true);
        transaction.add(name);
      },
    },
  };
}

test('transactional migration and ledger entry commit together', async () => {
  const f = fixture();
  await executeMigrationStep(name, 'transactional', f.operations);
  assert.deepEqual(f.events, ['begin', 'prepare', 'apply', 'record', 'commit']);
  assert.deepEqual([...f.persisted], ['schema', name]);
});

test('transactional DDL, ledger or commit failure rolls back the simulated step', async () => {
  for (const failure of ['apply', 'record', 'commit']) {
    const f = fixture(failure);
    await assert.rejects(executeMigrationStep(name, 'transactional', f.operations));
    assert.equal(f.persisted.size, 0);
    assert.equal(f.events.at(-1), 'rollback');
  }
});

test('failed preflight never invokes migration code', async () => {
  for (const mode of ['legacy', 'transactional'] as const) {
    const f = fixture('prepare');
    await assert.rejects(executeMigrationStep(name, mode, f.operations));
    assert.deepEqual(f.events, ['begin', 'prepare', 'rollback']);
    assert.equal(f.persisted.size, 0);
  }
});

test('legacy migration commits marker before DDL and finalizes it after success', async () => {
  const f = fixture();
  await executeMigrationStep(name, 'legacy', f.operations);
  assert.deepEqual(f.events, [
    'begin',
    'prepare',
    'mark',
    'commit',
    'apply',
    'begin',
    'finish',
    'commit',
  ]);
  assert.deepEqual([...f.persisted], ['schema', name]);
});

test('legacy marker failure prevents DDL', async () => {
  const f = fixture('mark');
  await assert.rejects(executeMigrationStep(name, 'legacy', f.operations));
  assert.deepEqual(f.events, ['begin', 'prepare', 'mark', 'rollback']);
  assert.equal(f.persisted.size, 0);
});

test('legacy DDL or ledger-finalization failure leaves a durable recovery blocker', async () => {
  for (const failure of ['apply', 'finish']) {
    const f = fixture(failure);
    await assert.rejects(
      executeMigrationStep(name, 'legacy', f.operations),
      /Legacy migration incomplete/,
    );
    assert.equal(f.persisted.has(legacyMarkerPrefix + name), true);
    assert.equal(f.persisted.has(name), false);
    assert.equal(f.persisted.has('schema'), failure === 'finish');
  }
});

test('recovery marker blocks status and further execution without revealing stored values', () => {
  assert.throws(
    () => validateMigrationLedger([name], [legacyMarkerPrefix + name]),
    /Incomplete legacy migration; recovery inspection required/,
  );
});

test('historical schema checkpoints allow empty baseline and a clean TODO upgrade', () => {
  const empty = { todos: null, categories: null, category_code: false };
  assert.doesNotThrow(() => assertLegacySchemaCheckpoint(name, empty));
  assert.doesNotThrow(() => assertLegacySchemaCheckpoint('0002-create-todos', empty));
  assert.doesNotThrow(() =>
    assertLegacySchemaCheckpoint('0003-create-todo-categories', { ...empty, todos: 'r' }),
  );
});

test('historical partial schema or missing expected tables block execution', () => {
  const empty = { todos: null, categories: null, category_code: false };
  assert.throws(() => assertLegacySchemaCheckpoint(name, undefined), /recovery inspection/);
  assert.throws(
    () => assertLegacySchemaCheckpoint('0002-create-todos', { ...empty, todos: 'r' }),
    /recovery inspection/,
  );
  for (const state of [
    empty,
    { ...empty, todos: 'v' },
    { ...empty, todos: 'r', categories: 'r' },
    { ...empty, todos: 'r', category_code: true },
  ]) {
    assert.throws(
      () => assertLegacySchemaCheckpoint('0003-create-todo-categories', state),
      /recovery inspection/,
    );
  }
});
