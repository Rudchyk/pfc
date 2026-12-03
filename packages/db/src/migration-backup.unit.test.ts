import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Sequelize } from 'sequelize';

import {
  migrationBackupMaxAgeMs,
  validateMigrationBackupEvidence,
  verifyMigrationBackup,
} from './migration-backup.ts';
import { resolveLocalTarget } from './target.ts';

const now = 1_800_000_000_000;
const expected = {
  archive: 'pfc_example.dump',
  checksum: 'a'.repeat(64) + '  pfc_example.dump',
  snapshot: {
    identity: {
      database: 'pfc',
      username: 'tester',
      session_username: 'tester',
      address: '127.0.0.1',
      port: 5432,
      oid: '12345',
      serverStarted: '123456789.000000',
    },
    status: { executed: [], pending: ['0001-baseline'], unknown: [] },
    registry: [{ name: '0001-baseline', sha256: 'b'.repeat(64) }],
  },
};
const evidence = { ...expected, version: 1, startedAt: now };

test('fresh migration evidence matches exact archive, target and plan', () => {
  assert.doesNotThrow(() => validateMigrationBackupEvidence(evidence, expected, now));
  assert.doesNotThrow(() =>
    validateMigrationBackupEvidence(evidence, expected, now + migrationBackupMaxAgeMs),
  );
});

test('missing, malformed, future or stale migration backup evidence is refused', () => {
  for (const invalid of [
    null,
    {},
    { ...evidence, version: 2 },
    { ...evidence, startedAt: now + 1 },
    { ...evidence, startedAt: now - migrationBackupMaxAgeMs - 1 },
    { ...evidence, startedAt: String(now) },
  ]) {
    assert.throws(
      () => validateMigrationBackupEvidence(invalid, expected, now),
      /Migration backup|migration backup/,
    );
  }
});

test('wrong archive or changed checksum cannot authorize migration', () => {
  for (const changed of [
    { ...evidence, archive: 'other.dump' },
    { ...evidence, checksum: 'c'.repeat(64) },
  ]) {
    assert.throws(() => validateMigrationBackupEvidence(changed, expected, now), /does not match/);
  }
});

test('different database identity, ledger or migration digest is refused', () => {
  for (const identity of [
    { database: 'pfc_test' },
    { port: 5433 },
    { oid: '99999' },
    { serverStarted: '999' },
    { username: 'other' },
  ]) {
    const changed = {
      ...evidence,
      snapshot: {
        ...expected.snapshot,
        identity: { ...expected.snapshot.identity, ...identity },
      },
    };
    assert.throws(() => validateMigrationBackupEvidence(changed, expected, now), /does not match/);
  }
  for (const snapshot of [
    { ...expected.snapshot, status: { executed: ['0001-baseline'], pending: [], unknown: [] } },
    { ...expected.snapshot, registry: [{ name: '0001-baseline', sha256: 'd'.repeat(64) }] },
  ]) {
    assert.throws(
      () => validateMigrationBackupEvidence({ ...evidence, snapshot }, expected, now),
      /does not match/,
    );
  }
});

test('migration verifier rejects forbidden storage before archive reads or database queries', async () => {
  const target = resolveLocalTarget('pfc', {
    DATABASE_URL: 'postgresql://tester:synthetic@127.0.0.1:5432/pfc',
  });
  const database = {
    query: async () => assert.fail('Unexpected database query'),
  } as unknown as Sequelize;

  await assert.rejects(
    verifyMigrationBackup(
      database,
      target,
      expected.snapshot.status,
      'docs/pfc/pfc_example.dump',
      'docs',
    ),
    /Backup storage inside the repository/,
  );
});
