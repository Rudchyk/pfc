import assert from 'node:assert/strict';
import { test } from 'node:test';

import { findSeedSet, parseSeedInvocation, planSeed, type StoredSeedRow } from './seed-plan.ts';

const set = findSeedSet('todo-categories');
const owned: StoredSeedRow[] = set.rows.map((row) => ({
  ...row,
  seedSet: set.name,
  seedVersion: set.version,
  referenced: false,
}));

test('reference categories have ten unique stable codes including other', () => {
  assert.equal(set.rows.length, 10);
  assert.equal(new Set(set.rows.map((row) => row.code)).size, 10);
  assert.equal(set.rows.find((row) => row.code === 'other')?.name, 'Інше');
});

test('empty seed plan inserts all rows; repeated apply is unchanged', () => {
  assert.ok(planSeed(set, []).items.every((item) => item.apply === 'insert'));
  assert.ok(planSeed(set, owned).items.every((item) => item.apply === 'unchanged'));
  assert.ok(planSeed(set, owned).items.every((item) => item.remove === 'delete'));
});

test('manual, modified and referenced categories are protected', () => {
  const rows = owned.map((row, index) =>
    index === 0
      ? { ...row, seedSet: null }
      : index === 1
        ? { ...row, name: 'Changed' }
        : index === 2
          ? { ...row, referenced: true }
          : row,
  );
  const plan = planSeed(set, rows);
  assert.equal(plan.items[0].apply, 'conflict');
  assert.equal(plan.items[1].remove, 'conflict');
  assert.equal(plan.items[2].remove, 'referenced');
  assert.equal(plan.items[2].apply, 'unchanged');
  assert.deepEqual(planSeed(set, [...owned, { ...owned[0], code: 'unexpected' }]).unexpectedOwned, [
    'unexpected',
  ]);
});

test('seed commands require explicit set and confirmation for writes', () => {
  assert.deepEqual(parseSeedInvocation(['list']), { command: 'list' });
  assert.equal(
    parseSeedInvocation(['plan', '--db=pfc_dev_15', '--set=todo-categories']).command,
    'plan',
  );
  assert.equal(
    parseSeedInvocation([
      'apply',
      '--db=pfc_dev_15',
      '--set=todo-categories',
      '--confirm=pfc_dev_15',
    ]).command,
    'apply',
  );
  for (const args of [
    ['list', '--db=pfc'],
    ['plan', '--db=pfc', '--set=unknown'],
    ['plan', '--set=todo-categories'],
    ['plan', '--db=pfc', '--set=todo-categories', '--confirm=pfc'],
    ['apply', '--db=pfc', '--set=todo-categories'],
    ['remove', '--db=pfc', '--set=todo-categories', '--confirm=pfc_test'],
    ['apply', '--db=pfc', '--db=pfc_test', '--set=todo-categories', '--confirm=pfc_test'],
  ])
    assert.throws(() => parseSeedInvocation(args));
});
