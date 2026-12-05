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

test('only restore accepts a canonical archive basename', () => {
  const file = 'pfc_2026-12-04T08-28-04-981Z_c4d2a520-0b7f-4ea8-8209-123207b52599.dump';
  assert.doesNotThrow(() =>
    validateDatabaseOperationOptions('restore', 'pfc_dev_14', {
      confirm: 'pfc_dev_14',
      file,
    }),
  );
  for (const target of ['pfc', 'pfc_test', 'pfc_dev_14', 'pfc_test_14']) {
    assert.throws(
      () => validateDatabaseOperationOptions('migrate', target, { confirm: target, file }),
      /Unexpected --file/,
    );
  }
  assert.throws(
    () => validateDatabaseOperationOptions('restore', 'pfc_dev_14', { confirm: 'pfc_dev_14' }),
    /Explicit --file/,
  );
  for (const invalid of [' ', '../' + file, '/tmp/' + file, 'C:/' + file]) {
    assert.throws(
      () =>
        validateDatabaseOperationOptions('restore', 'pfc_dev_14', {
          confirm: 'pfc_dev_14',
          file: invalid,
        }),
      /canonical backup filename/,
    );
  }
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

test('persistent staging requires matching migration confirmation and accepts only same-environment restore', () => {
  assert.doesNotThrow(() =>
    validateDatabaseOperationOptions('backup', 'pfc_staging', {
      'for-migration': true,
      confirm: 'pfc_staging',
    }),
  );
  assert.throws(() =>
    validateDatabaseOperationOptions('backup', 'pfc_staging_test', {
      'for-migration': true,
      confirm: 'pfc_staging_test',
    }),
  );
  assert.throws(() => validateDatabaseOperationOptions('migrate', 'pfc_staging', {}));
  assert.throws(() =>
    validateDatabaseOperationOptions('restore', 'pfc_staging_test', {
      confirm: 'pfc_staging_test',
      file: 'pfc_staging_2026-12-04T08-28-04-981Z_c4d2a520-0b7f-4ea8-8209-123207b52599.dump',
    }),
  );
});
