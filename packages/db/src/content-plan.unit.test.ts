import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { todoCategories } from '../seeds/reference/todo-categories.ts';
import {
  loadContentPackage,
  parseContentInvocation,
  validateContentPackage,
} from './content-package.ts';
import { planContent } from './content-plan.ts';

const manifest = { id: 'todo-example', schemaVersion: 1, type: 'todos' };
const row = {
  id: 'f1ac5723-6bb6-48a3-a02a-39bdcba1cc01',
  title: 'Придбати ноутбук',
  categoryCode: 'electronics',
  completed: false,
};
const categories = todoCategories.rows.map((category) => category.code);

test('example content package contains exactly three distinct TODOs', async () => {
  const content = await loadContentPackage(
    fileURLToPath(new URL('../content/todo-example', import.meta.url)),
  );
  assert.equal(content.rows.length, 3);
  assert.deepEqual(
    content.rows.map((item) => item.categoryCode),
    ['electronics', 'home-garden', 'other'],
  );
  assert.equal(new Set(content.rows.map((item) => item.id)).size, 3);
});

test('content validation rejects invalid manifests, rows and duplicate identities', () => {
  assert.throws(() => validateContentPackage({ ...manifest, schemaVersion: 2 }, [row]));
  assert.throws(() => validateContentPackage(manifest, []));
  assert.throws(() => validateContentPackage(manifest, [{ ...row, title: ' ' }]));
  assert.throws(() => validateContentPackage(manifest, [{ ...row, title: 'x'.repeat(256) }]));
  assert.throws(() => validateContentPackage(manifest, [{ ...row, id: 'invalid' }]));
  assert.throws(() => validateContentPackage(manifest, [{ ...row, completed: 'false' }]));
  assert.throws(() => validateContentPackage(manifest, [{ ...row, categoryCode: undefined }]));
  assert.throws(() => validateContentPackage(manifest, [{ ...row, unexpected: true }]));
  assert.throws(() =>
    validateContentPackage(manifest, [row, { ...row, id: row.id.toUpperCase() }]),
  );
  assert.equal(
    validateContentPackage(manifest, [{ ...row, title: ' title ' }]).rows[0].title,
    'title',
  );
});

test('content CLI separates DB-free validation, preview and confirmed writes', () => {
  assert.equal(
    parseContentInvocation(['validate', '--package=packages/db/content/todo-example']).command,
    'validate',
  );
  assert.equal(parseContentInvocation(['plan', '--package=x', '--db=pfc_dev_16']).command, 'plan');
  assert.equal(
    parseContentInvocation(['apply', '--package=x', '--db=pfc_dev_16', '--confirm=pfc_dev_16'])
      .command,
    'apply',
  );
  for (const args of [
    ['validate'],
    ['validate', '--package=x', '--db=pfc'],
    ['plan', '--package=x'],
    ['plan', '--package=x', '--db=pfc', '--confirm=pfc'],
    ['apply', '--package=x', '--db=pfc'],
    ['apply', '--package=x', '--db=pfc', '--confirm=pfc_test'],
    ['apply', '--package=x', '--db=pfc', '--db=pfc_test', '--confirm=pfc_test'],
  ])
    assert.throws(() => parseContentInvocation(args));
});

test('content plan is insert-only and detects unchanged and edited identities', () => {
  const content = validateContentPackage(manifest, [row]);
  assert.equal(planContent(content, [], categories).counts.insert, 1);
  const repeat = planContent(content, [row], categories);
  assert.equal(repeat.counts.unchanged, 1);
  assert.equal(repeat.counts.insert, 0);
  const conflict = planContent(content, [{ ...row, completed: true }], categories);
  assert.equal(conflict.counts.conflict, 1);
  assert.equal(conflict.blocked, true);
  assert.equal(planContent(content, [{ ...row, categoryCode: null }], categories).blocked, true);
  assert.equal(
    planContent(content, [{ ...row, id: 'f1ac5723-6bb6-48a3-a02a-39bdcba1cc04' }], categories)
      .counts.insert,
    1,
  );
});

test('content plan refuses unresolved categories and incomplete reference data', () => {
  const content = validateContentPackage(manifest, [row]);
  const unknown = validateContentPackage(manifest, [{ ...row, categoryCode: 'unknown' }]);
  assert.equal(planContent(unknown, [], categories).counts.missingCategory, 1);
  assert.equal(planContent(unknown, [], categories).blocked, true);
  const missing = planContent(
    content,
    [],
    categories.filter((code) => code !== 'other'),
  );
  assert.deepEqual(missing.missingReferenceCodes, ['other']);
  assert.equal(missing.blocked, true);
});

test('explicit server content root accepts a private external package and refuses sibling paths', async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'pfc-content-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const root = join(tmp, 'content');
  const pkg = join(root, 'example');
  const outside = join(tmp, 'outside');
  for (const directory of [pkg, outside]) {
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, 'manifest.json'), JSON.stringify(manifest));
    writeFileSync(join(directory, 'data.json'), JSON.stringify([row]));
  }
  assert.equal((await loadContentPackage(pkg, root)).rows.length, 1);
  await assert.rejects(loadContentPackage(outside, root));
  await assert.rejects(loadContentPackage(pkg));
});
