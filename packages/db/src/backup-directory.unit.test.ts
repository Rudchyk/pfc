import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';

import { resolveTargetBackupDirectory } from './backup-directory.ts';

const target = 'example';

async function fixture(t: TestContext) {
  const scratch = await mkdtemp(join(tmpdir(), 'pfc-backup-directory-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));
  const root = join(scratch, 'repository');
  const external = join(scratch, 'external');
  await mkdir(root);
  await mkdir(external);
  return { root, external };
}

test('creation and verification accept canonical default and external storage', async (t) => {
  const { root, external } = await fixture(t);
  for (const override of [undefined, external]) {
    const created = await resolveTargetBackupDirectory(target, override, { root, create: true });
    const expected = await realpath(join(override ?? join(root, 'packages/db/backups'), target));
    assert.equal(created, expected);
    assert.equal(await resolveTargetBackupDirectory(target, override, { root }), expected);
  }
});

test('creation and verification reject forbidden repository storage before creating it', async (t) => {
  const { root } = await fixture(t);
  for (const override of ['docs', 'packages/db/backups-other', '../repository']) {
    for (const create of [false, true]) {
      await assert.rejects(
        resolveTargetBackupDirectory(target, override, { root, create }),
        /Backup storage inside the repository/,
      );
    }
  }
  await assert.rejects(stat(join(root, 'docs')), { code: 'ENOENT' });
  await assert.rejects(stat(join(root, 'packages')), { code: 'ENOENT' });
});

test('both modes reject configured storage redirected into forbidden repository paths', async (t) => {
  const { root, external } = await fixture(t);
  const forbidden = join(root, 'docs');
  await mkdir(forbidden);
  const alias = join(external, 'alias');
  await symlink(forbidden, alias, 'junction');
  for (const create of [false, true]) {
    await assert.rejects(
      resolveTargetBackupDirectory(target, alias, { root, create }),
      /Backup storage inside the repository/,
    );
  }
});

test('both modes reject a target directory redirected outside configured storage', async (t) => {
  const { root, external } = await fixture(t);
  const storage = join(root, 'packages/db/backups');
  await mkdir(storage, { recursive: true });
  await symlink(external, join(storage, target), 'junction');
  for (const create of [false, true]) {
    await assert.rejects(
      resolveTargetBackupDirectory(target, storage, { root, create }),
      /Backup directory redirects outside the configured storage/,
    );
  }
});

test('verification does not create missing storage or missing target directories', async (t) => {
  const { root, external } = await fixture(t);
  await assert.rejects(resolveTargetBackupDirectory(target, undefined, { root }), {
    code: 'ENOENT',
  });
  await assert.rejects(stat(join(root, 'packages')), { code: 'ENOENT' });
  await assert.rejects(resolveTargetBackupDirectory(target, external, { root }), {
    code: 'ENOENT',
  });
  await assert.rejects(stat(join(external, target)), { code: 'ENOENT' });
});

test('verification refuses a regular file as a target directory', async (t) => {
  const { root, external } = await fixture(t);
  await writeFile(join(external, target), 'synthetic fixture');
  await assert.rejects(
    resolveTargetBackupDirectory(target, external, { root }),
    /Backup target must be a directory/,
  );
});

test('target directories cannot alias another target inside storage', async (t) => {
  const { root, external } = await fixture(t);
  const other = join(external, 'other');
  await mkdir(other);
  await symlink(other, join(external, target), 'junction');
  for (const create of [false, true]) {
    await assert.rejects(
      resolveTargetBackupDirectory(target, external, { root, create }),
      /must not redirect to another directory/,
    );
  }
});
