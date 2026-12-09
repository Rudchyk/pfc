import assert from 'node:assert/strict';
import { mkdtemp, rm, realpath, writeFile, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  listRegular,
  regularArchive,
  regularFolder,
  retentionCandidates,
  retainRegular,
} from './server-backup.ts';

const name = (date: string) =>
  'pfc_prod_' + date + 'T00-00-00-000Z_a1234567-1234-1234-1234-123456789abc.dump';

test('retention removes only older than fourteen days and keeps newest', () => {
  const old = name('2026-11-01');
  const boundary = name('2026-11-25');
  const newest = name('2026-12-09');
  const now = Date.parse('2026-12-09T00:00:00Z');
  assert.deepEqual(retentionCandidates([boundary, newest, old], now), [old]);
  assert.deepEqual(retentionCandidates([old], now), []);
});

test('staging retention always refuses', async () => {
  await assert.rejects(retainRegular('/unused', 'pfc_staging', true), /production-only/);
});

test(
  'regular storage is distinct, private and fails closed on incomplete or unsafe archive',
  { skip: process.platform !== 'linux' },
  async (t) => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'pfc-regular-backup-')));
    t.after(() => rm(root, { recursive: true, force: true }));
    assert.deepEqual(await listRegular(root, 'pfc_prod'), []);
    const folder = await regularFolder(root, 'pfc_prod', true);
    assert.equal(folder, join(root, 'regular', 'pfc_prod'));
    const archive = name('2026-12-09');
    await assert.rejects(regularArchive(root, 'pfc_prod', '../' + archive));
    await writeFile(join(folder, archive), 'fake dump', { mode: 0o600 });
    await assert.rejects(listRegular(root, 'pfc_prod'));
    await writeFile(join(folder, archive + '.sha256'), 'bad checksum', { mode: 0o600 });
    await assert.rejects(listRegular(root, 'pfc_prod'), /checksum mismatch/);
    await chmod(join(folder, archive), 0o644);
    await assert.rejects(listRegular(root, 'pfc_prod'), /Unsafe regular backup file/);
  },
);
