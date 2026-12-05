import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Sequelize } from 'sequelize';
import { isPristineInitialDatabase } from './initial-migration.ts';

test('initial migration pristine proof is a read-only catalog query, not row counts or ledger alone', async () => {
  const database = {
    query: async (sql: string) => {
      assert.match(sql, /^SELECT NOT \(/);
      for (const catalog of [
        'pg_namespace',
        'pg_depend',
        'pg_proc',
        'pg_type',
        'pg_operator',
        'pg_cast',
        'pg_class',
        'pg_extension',
        'pg_largeobject_metadata',
        'pg_event_trigger',
        'pg_publication',
        'pg_foreign_server',
        'pg_foreign_data_wrapper',
        'pg_default_acl',
        'pg_subscription',
        'pg_shdepend',
      ])
        assert.ok(sql.includes('pg_catalog.' + catalog));
      assert.ok(sql.includes("to_regclass('public.sequelize_meta') IS NOT NULL"));
      return [{ pristine: true }];
    },
  } as unknown as Sequelize;
  assert.equal(await isPristineInitialDatabase(database), true);
});

test('occupied, malformed, ambiguous or unreadable pristine evidence cannot bypass backup', async () => {
  for (const rows of [
    [],
    [{ pristine: false }],
    [{ pristine: null }],
    [{ pristine: 'true' }],
    [{ pristine: 1 }],
    [{}],
    [{ pristine: true }, { pristine: true }],
  ]) {
    const database = { query: async () => rows } as unknown as Sequelize;
    assert.equal(await isPristineInitialDatabase(database), false);
  }
  const database = {
    query: async () => {
      throw new Error('catalog read failed');
    },
  } as unknown as Sequelize;
  assert.equal(await isPristineInitialDatabase(database), false);
});
