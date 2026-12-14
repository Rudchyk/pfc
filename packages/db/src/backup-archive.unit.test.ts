import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';

import {
  assertRegularBackupFile,
  parseBackupArchiveName,
  resolveRestoreArchive,
  selectLatestMigrationArchive,
} from './backup-archive.ts';

const id = 'c4d2a520-0b7f-4ea8-8209-123207b52599';
const older = 'pfc_2026-12-04T08-00-00-000Z_' + id + '.dump';
const newer = 'pfc_2026-12-04T08-01-00-000Z_' + id + '.dump';
const qa = 'pfc_test_14_2026-12-04T08-02-00-000Z_' + id + '.dump';

async function fixture(t: TestContext) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pfc-archive-selection-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const working = join(root, 'pfc');
  await mkdir(working);
  return { root, working };
}

test('canonical names identify a valid source DB and UTC timestamp', () => {
  assert.deepEqual(parseBackupArchiveName(older), {
    source: 'pfc',
    timestamp: '2026-12-04T08-00-00-000Z',
  });
  assert.equal(parseBackupArchiveName(qa).source, 'pfc_test_14');
  for (const invalid of [
    '../' + older,
    '/tmp/' + older,
    'C:/' + older,
    'C:' + older,
    '..\\' + older,
    older + '\n',
    older + '.sha256',
    older.replace('pfc_', 'postgres_'),
    older.replace('12-04', '02-30'),
  ]) {
    assert.throws(() => parseBackupArchiveName(invalid), /backup filename/);
  }
});

test('latest selection is deterministic and scoped to the exact target directory', async (t) => {
  const { root, working } = await fixture(t);
  for (const name of [newer, older, qa, 'irrelevant.txt']) {
    await writeFile(join(working, name), 'synthetic fixture');
  }
  await writeFile(join(working, older + '.migration.json'), '{}');
  assert.equal(await selectLatestMigrationArchive('pfc', root), join(working, newer));
});

test('newest incomplete triplet is selected, never an older complete candidate', async (t) => {
  const { root, working } = await fixture(t);
  for (const suffix of ['', '.sha256', '.migration.json']) {
    await writeFile(join(working, older + suffix), 'synthetic fixture');
  }
  await writeFile(join(working, newer + '.sha256'), 'synthetic fixture');
  const selected = await selectLatestMigrationArchive('pfc', root);
  assert.equal(selected, join(working, newer));
  await assert.rejects(assertRegularBackupFile(selected), { code: 'ENOENT' });
});

test('missing or tied candidates fail closed without creating directories', async (t) => {
  const { root, working } = await fixture(t);
  await assert.rejects(selectLatestMigrationArchive('pfc', root), /No migration backup/);
  await assert.rejects(selectLatestMigrationArchive('pfc_test', root), { code: 'ENOENT' });
  await assert.rejects(stat(join(root, 'pfc_test')), { code: 'ENOENT' });
  await writeFile(join(working, newer), 'synthetic fixture');
  await writeFile(join(working, newer.replace('c4d2a520', 'a4d2a520')), 'synthetic fixture');
  await assert.rejects(selectLatestMigrationArchive('pfc', root), /Ambiguous latest backup/);
});

test('restore resolves the source name, not the destination or a loose file', async (t) => {
  const { root, working } = await fixture(t);
  const source = join(root, 'pfc_test_14');
  await mkdir(source);
  await writeFile(join(working, qa), 'wrong directory');
  await writeFile(join(source, qa), 'synthetic fixture');
  await assert.rejects(resolveRestoreArchive(qa, root), { code: 'ENOENT' });
  await writeFile(join(source, qa + '.sha256'), 'synthetic fixture');
  assert.equal(await resolveRestoreArchive(qa, root), join(source, qa));
});

test('restore and migration reject nonregular archive or sidecar entries', async (t) => {
  const { root, working } = await fixture(t);
  const archive = join(working, newer);
  await mkdir(archive);
  await assert.rejects(resolveRestoreArchive(newer, root), /regular, non-symlink/);
  await assert.rejects(assertRegularBackupFile(archive), /regular, non-symlink/);
  const file = join(working, older);
  await writeFile(file, 'synthetic fixture');
  // File symlinks may require elevated permissions on Windows. Exercise when supported.
  try {
    await symlink(file, file + '.sha256', 'file');
  } catch (error) {
    if (process.platform === 'win32' && (error as NodeJS.ErrnoException).code === 'EPERM') {
      t.diagnostic('File symlink unavailable on this Windows host.');
      return;
    }
    throw error;
  }
  await assert.rejects(resolveRestoreArchive(older, root), /regular, non-symlink/);
  await assert.rejects(assertRegularBackupFile(file + '.sha256'), /regular, non-symlink/);
});

test('production filename is server-only and can be selected by exact production target', async (t) => {
  const { root } = await fixture(t);
  const name = older.replace('pfc_', 'pfc_prod_');
  assert.throws(() => parseBackupArchiveName(name));
  assert.equal(parseBackupArchiveName(name, true).source, 'pfc_prod');
  const dir = join(root, 'pfc_prod');
  await mkdir(dir);
  await writeFile(join(dir, name), 'fixture');
  assert.equal(await selectLatestMigrationArchive('pfc_prod', root), join(dir, name));
});
