import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Sequelize } from 'sequelize';

import { getVerifiedMigrations } from './migration-registry.ts';
import { inspectRuntimePrivileges, serverPlan } from './server-migration.ts';
import { resolveServerTarget } from './server-target.ts';

const target = resolveServerTarget(
  'staging',
  'pfc_staging',
  5432,
  'postgresql://pfc_staging_migrate:dummy@127.0.0.1:5432/pfc_staging',
);
const identity = {
  database: target.name,
  username: target.user,
  session_username: target.user,
  address: target.host,
  port: target.port,
  oid: '12345',
  serverStarted: '100.0',
  permitted: true,
};
const context = {
  host: 'shared',
  environment: 'staging',
  revision: 'a'.repeat(40),
  release: '2026-12-07T09-00-00-000Z_aaaaaaaaaaaa',
  backupDirectory: '/private/backups',
};
function database(...responses: unknown[][]): Sequelize {
  return {
    query: async (sql: string) => {
      assert.match(sql.trim(), /^SELECT/);
      assert.ok(responses.length > 0, 'Unexpected query');
      return responses.shift();
    },
  } as unknown as Sequelize;
}

test('server plan binds actual identity and registry, and grants pristine exception only on proof', async () => {
  const plan = await serverPlan(
    database([identity], [{ kind: null }], [{ pristine: true }]),
    target,
    context,
  );
  assert.equal(plan.pristine, true);
  assert.equal(plan.backupRequired, false);
  assert.equal(plan.status.pending.length, getVerifiedMigrations().length);
  const occupied = await serverPlan(
    database([identity], [{ kind: null }], [{ pristine: false }]),
    target,
    context,
  );
  assert.equal(occupied.backupRequired, true);
  assert.notEqual(plan.confirmation, occupied.confirmation);
  const changed = await serverPlan(
    database([{ ...identity, oid: '12346' }], [{ kind: null }], [{ pristine: true }]),
    target,
    context,
  );
  assert.notEqual(plan.confirmation, changed.confirmation);
  for (const row of [
    { ...identity, permitted: false },
    { ...identity, database: 'pfc_prod' },
    { ...identity, session_username: 'postgres' },
  ]) {
    await assert.rejects(serverPlan(database([row]), target, context));
  }
  await assert.rejects(
    serverPlan(database([identity], [{ kind: 'r' }], [{ name: 'unknown' }]), target, context),
  );
});

test('runtime privileges fail closed on any mismatch or missing role', async () => {
  assert.deepEqual(await inspectRuntimePrivileges(database([{ permitted: true }]), 'staging'), {
    role: 'pfc_staging_runtime',
    permitted: true,
  });
  await assert.rejects(inspectRuntimePrivileges(database([{ permitted: false }]), 'staging'));
  await assert.rejects(inspectRuntimePrivileges(database([]), 'production'));
});
