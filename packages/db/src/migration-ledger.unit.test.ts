import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ledgerExists, validateMigrationLedger } from './migration-ledger.ts';

const registry = ['0001-baseline', '0002-create-todos', '0003-create-todo-categories'];

test('absent ledger and regular table are recognized', () => {
  assert.equal(ledgerExists(null), false);
  assert.equal(ledgerExists('r'), true);
});

test('unexpected ledger relations or missing catalog results fail closed', () => {
  for (const kind of ['v', 'm', 'f', 'p', 'S', undefined, 1]) {
    assert.throws(() => ledgerExists(kind), /Invalid migration ledger relation/);
  }
});

test('every contiguous registry prefix has the expected pending migrations', () => {
  for (let count = 0; count <= registry.length; count++) {
    assert.deepEqual(validateMigrationLedger(registry, registry.slice(0, count)), {
      executed: registry.slice(0, count),
      pending: registry.slice(count),
      unknown: [],
    });
  }
});

test('ledger row order does not imply historical execution order', () => {
  assert.deepEqual(validateMigrationLedger(registry, [...registry].reverse()), {
    executed: registry,
    pending: [],
    unknown: [],
  });
});

test('gaps or missing initial migrations fail closed', () => {
  for (const applied of [[registry[0], registry[2]], [registry[1]], registry.slice(1)]) {
    assert.throws(
      () => validateMigrationLedger(registry, applied),
      /not a contiguous registry prefix/,
    );
  }
});

test('unknown entries fail closed without disclosing raw database values', () => {
  assert.throws(
    () => validateMigrationLedger(registry, [registry[0], 'unexpected']),
    /^Error: Unknown migration ledger entries; migration refused\.$/,
  );
});

test('duplicate ledger entries fail closed', () => {
  assert.throws(
    () => validateMigrationLedger(registry, [registry[0], registry[0]]),
    /Duplicate migration ledger entries/,
  );
});

test('malformed ledger entries fail closed', () => {
  for (const value of [null, undefined, 1, {}, '']) {
    assert.throws(
      () => validateMigrationLedger(registry, [registry[0], value]),
      /Invalid migration ledger entry/,
    );
  }
});
