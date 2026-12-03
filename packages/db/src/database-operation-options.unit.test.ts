import assert from 'node:assert/strict';
import { test } from 'node:test';

import { validateDatabaseOperationOptions } from './database-operation-options.ts';

test('all migration targets require explicit matching confirmation', () => {
  for (const target of ['pfc', 'pfc_test', 'pfc_dev_14', 'pfc_test_14']) {
    for (const confirm of [undefined, 'other']) {
      assert.throws(
        () => validateDatabaseOperationOptions('migrate', target, { confirm }),
        /Explicit --confirm/,
      );
    }
    assert.doesNotThrow(() =>
      validateDatabaseOperationOptions('migrate', target, { confirm: target }),
    );
  }
});

test('migration backup mode requires working target and separate confirmation', () => {
  assert.doesNotThrow(() =>
    validateDatabaseOperationOptions('backup', 'pfc', { 'for-migration': true, confirm: 'pfc' }),
  );
  assert.throws(
    () => validateDatabaseOperationOptions('backup', 'pfc', { 'for-migration': true }),
    /Explicit --confirm/,
  );
  assert.throws(
    () =>
      validateDatabaseOperationOptions('backup', 'pfc_test', {
        'for-migration': true,
        confirm: 'pfc_test',
      }),
    /reserved for the working database/,
  );
});

test('named archive is allowed only for restore and working migrations', () => {
  assert.doesNotThrow(() =>
    validateDatabaseOperationOptions('migrate', 'pfc', { confirm: 'pfc', file: 'archive.dump' }),
  );
  assert.throws(
    () =>
      validateDatabaseOperationOptions('migrate', 'pfc_test', { confirm: 'pfc_test', file: 'x' }),
    /Unexpected --file/,
  );
  assert.throws(
    () => validateDatabaseOperationOptions('migrate', 'pfc', { confirm: 'pfc', file: ' ' }),
    /must not be empty/,
  );
  assert.throws(
    () => validateDatabaseOperationOptions('restore', 'pfc_dev_14', { confirm: 'pfc_dev_14' }),
    /Explicit --file/,
  );
});

test('ordinary backup and status retain existing options and reject unrelated flags', () => {
  assert.doesNotThrow(() => validateDatabaseOperationOptions('backup', 'pfc', {}));
  assert.doesNotThrow(() => validateDatabaseOperationOptions('status', 'pfc', {}));
  assert.throws(
    () => validateDatabaseOperationOptions('status', 'pfc', { 'for-migration': true }),
    /Unexpected --for-migration/,
  );
  assert.throws(
    () => validateDatabaseOperationOptions('backup', 'pfc', { confirm: 'pfc' }),
    /Unexpected --confirm/,
  );
});
