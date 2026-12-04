import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import type { Sequelize } from 'sequelize';

import {
  migrationBackupMaxAgeMs,
  validateMigrationBackupEvidence,
  verifyMigrationBackup,
} from './migration-backup.ts';
import { getVerifiedMigrations } from './migration-registry.ts';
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
    verifyMigrationBackup(database, target, expected.snapshot.status, 'docs'),
    /Backup storage inside the repository/,
  );
});

test('automatic verification accepts the newest fresh matching triplet and never falls back', async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pfc-migration-verifier-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, 'pfc');
  await mkdir(directory);
  const target = resolveLocalTarget('pfc', {
    DATABASE_URL: 'postgresql://tester:synthetic@127.0.0.1:5432/pfc',
  });
  const snapshot = {
    ...expected.snapshot,
    registry: getVerifiedMigrations().map(({ name, sha256 }) => ({ name, sha256 })),
  };
  let queries = 0;
  const database = {
    query: async () => {
      queries++;
      return [snapshot.identity];
    },
  } as unknown as Sequelize;
  const startedAt = Date.now() - 10_000;
  const old = 'pfc_2026-12-04T08-00-00-000Z_c4d2a520-0b7f-4ea8-8209-123207b52599.dump';
  const latest = 'pfc_2026-12-04T08-01-00-000Z_c4d2a520-0b7f-4ea8-8209-123207b52599.dump';

  async function writeTriplet(name: string, start: number, manifest = true) {
    const file = join(directory, name);
    const payload = 'synthetic archive fixture, not a database dump';
    const checksum = createHash('sha256').update(payload).digest('hex') + '  ' + name;
    await writeFile(file, payload);
    await writeFile(file + '.sha256', checksum + '\n');
    if (manifest) {
      await writeFile(
        file + '.migration.json',
        JSON.stringify({ version: 1, archive: name, checksum, startedAt: start, snapshot }),
      );
    }
  }

  await writeTriplet(old, startedAt);
  await writeTriplet(latest, startedAt + 1_000, false);
  const verify = () => verifyMigrationBackup(database, target, snapshot.status, root);

  await assert.rejects(verify(), /Could not verify latest migration backup/);
  assert.equal(queries, 0);

  await writeTriplet(latest, startedAt + 1_000);
  await verify();
  assert.equal(queries, 1);

  await writeFile(join(directory, latest), 'changed synthetic payload');
  await assert.rejects(verify(), /Backup checksum mismatch/);
  assert.equal(queries, 1);

  await writeTriplet(latest, Date.now() - migrationBackupMaxAgeMs - 1_000);
  await assert.rejects(verify(), /stale or has an invalid timestamp/);
  assert.equal(queries, 2);
});
