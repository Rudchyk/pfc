import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { MigrationStatus } from './migration-ledger.ts';
import { runCloneFlow, runMigrationFlow } from './workflows.ts';

const pending: MigrationStatus = { executed: [], pending: ['0001-baseline'], unknown: [] };
const applied: MigrationStatus = { executed: ['0001-baseline'], pending: [], unknown: [] };

function migrationOperations(events: string[], failBackup = false) {
  let completed = false;
  return {
    status: async () => {
      events.push('status');
      return completed ? applied : pending;
    },
    verifyBackup: async (status: MigrationStatus) => {
      assert.deepEqual(status, pending);
      events.push('verify');
      if (failBackup) throw new Error('backup failed');
    },
    apply: async () => {
      events.push('apply');
      completed = true;
      return 1;
    },
  };
}

test('working database migration verifies selected backup and rechecks plan before apply', async () => {
  const events: string[] = [];
  const operations = migrationOperations(events);
  assert.equal(await runMigrationFlow('pfc', operations), 1);
  assert.deepEqual(events, ['status', 'verify', 'status', 'apply', 'status']);
  events.length = 0;
  assert.equal(await runMigrationFlow('pfc', operations), 0);
  assert.deepEqual(events, ['status']);
});

test('selected backup verification failure blocks every migration write', async () => {
  const events: string[] = [];
  await assert.rejects(runMigrationFlow('pfc', migrationOperations(events, true)), /backup failed/);
  assert.deepEqual(events, ['status', 'verify']);
});

test('test and temporary database migrations do not require a backup', async () => {
  for (const name of ['pfc_test', 'pfc_dev_11', 'pfc_test_11']) {
    const events: string[] = [];
    assert.equal(await runMigrationFlow(name, migrationOperations(events, true)), 1);
    assert.deepEqual(events, ['status', 'apply', 'status']);
  }
});

test('unknown ledger and failed post-migration verification are rejected', async () => {
  const events: string[] = [];
  const operations = migrationOperations(events);
  await assert.rejects(
    runMigrationFlow('pfc', {
      ...operations,
      status: async () => ({ ...pending, unknown: ['unexpected'] }),
    }),
    /Unknown migration/,
  );
  assert.deepEqual(events, []);
  await assert.rejects(
    runMigrationFlow('pfc', { ...operations, status: async () => pending }),
    /Migration verification failed/,
  );
});

test('changed plan after backup verification blocks application', async () => {
  const events: string[] = [];
  const operations = migrationOperations(events);
  let checks = 0;
  await assert.rejects(
    runMigrationFlow('pfc', {
      ...operations,
      status: async () => (++checks === 1 ? pending : applied),
    }),
    /Migration plan changed/,
  );
  assert.deepEqual(events, ['verify']);
});

function cloneOperations(events: string[], failure?: string) {
  function step(name: string) {
    events.push(name);
    if (failure === name) throw new Error(name);
  }
  return {
    preflight: async () => step('preflight'),
    backupAndVerify: async () => {
      step('backup');
      return 'archive.dump';
    },
    create: async () => step('create'),
    restore: async (archive: string) => {
      assert.equal(archive, 'archive.dump');
      step('restore');
    },
  };
}

test('clone uses verified backup before create and restore', async () => {
  const events: string[] = [];
  assert.equal(await runCloneFlow(cloneOperations(events)), 'archive.dump');
  assert.deepEqual(events, ['preflight', 'backup', 'create', 'restore']);
});

test('clone preflight and backup failures prevent target creation', async () => {
  for (const failure of ['preflight', 'backup']) {
    const events: string[] = [];
    await assert.rejects(runCloneFlow(cloneOperations(events, failure)));
    assert.deepEqual(events, failure === 'preflight' ? ['preflight'] : ['preflight', 'backup']);
  }
});

test('clone create or restore failure stops without automatic cleanup', async () => {
  for (const failure of ['create', 'restore']) {
    const events: string[] = [];
    await assert.rejects(runCloneFlow(cloneOperations(events, failure)), /Clone did not complete/);
    assert.deepEqual(
      events,
      failure === 'create'
        ? ['preflight', 'backup', 'create']
        : ['preflight', 'backup', 'create', 'restore'],
    );
  }
});

test('persistent staging uses the existing verified backup migration gate', async () => {
  const events: string[] = [];
  assert.equal(await runMigrationFlow('pfc_staging', migrationOperations(events)), 1);
  assert.deepEqual(events, ['status', 'verify', 'status', 'apply', 'status']);
  const failed: string[] = [];
  await assert.rejects(
    runMigrationFlow('pfc_staging', migrationOperations(failed, true)),
    /backup failed/,
  );
  assert.deepEqual(failed, ['status', 'verify']);
});
