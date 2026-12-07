import assert from 'node:assert/strict';
import { test } from 'node:test';
import type pg from 'pg';
import { probeRuntimeDatabase } from './runtime-health.ts';

const env = { DATABASE_URL: 'postgres://test:secret@127.0.0.1:5432/pfc_staging_test' };
const identity = {
  database: 'pfc_staging_test',
  username: 'test',
  session_username: 'test',
  address: '127.0.0.1',
  port: 5432,
};

test('smoke and invalid targets never open a database connection', async () => {
  for (const input of [{ SMOKE_MODE: '1' }, {}, { DATABASE_URL: 'invalid' }]) {
    let calls = 0;
    assert.equal(
      await probeRuntimeDatabase(input, () => {
        calls++;
        throw new Error();
      }),
      false,
    );
    assert.equal(calls, 0);
  }
});

test('checks verified identity with bounded read-only query and cleans up', async () => {
  for (const outcome of ['success', 'wrong', 'connect', 'query', 'cleanup']) {
    const calls: string[] = [];
    const ready = await probeRuntimeDatabase(env, (config) => {
      assert.equal(config.connectionTimeoutMillis, 750);
      assert.equal(config.query_timeout, 750);
      assert.equal(config.statement_timeout, 750);
      return {
        on() {},
        async connect() {
          calls.push('connect');
          if (outcome === 'connect') throw new Error('secret');
        },
        async query(sql: string) {
          calls.push('query');
          assert.match(sql, /^SELECT current_database\(\)/);
          if (outcome === 'query') throw new Error('secret');
          return {
            rows: [{ ...identity, database: outcome === 'wrong' ? 'pfc_prod' : identity.database }],
          };
        },
        async end() {
          calls.push('end');
          if (outcome === 'cleanup') throw new Error('secret');
        },
      } as unknown as pg.Client;
    });
    assert.equal(ready, outcome === 'success');
    assert.deepEqual(
      calls,
      outcome === 'connect' ? ['connect', 'end'] : ['connect', 'query', 'end'],
    );
  }
});
