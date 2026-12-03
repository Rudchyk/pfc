import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  getVerifiedMigrations,
  migrationDigest,
  validateMigrationRegistry,
} from './migration-registry.ts';

function entry(name: string, source: string) {
  return { name, sha256: migrationDigest(source) };
}

const first = entry('0001-baseline', 'first\n');
const second = entry('0002-add-todos', 'second\n');
const files = new Map([
  ['0001-baseline.ts', 'first\n'],
  ['0002-add-todos.ts', 'second\n'],
]);

test('the actual migration registry and pinned source files match', () => {
  assert.deepEqual(
    getVerifiedMigrations()
      .slice(0, 3)
      .map((migration) => migration.name),
    ['0001-baseline', '0002-create-todos', '0003-create-todo-categories'],
  );
});

test('a contiguous registry with matching files is accepted', () => {
  assert.doesNotThrow(() => validateMigrationRegistry([first, second], files));
});

test('migration digests normalize CRLF but not other source changes', () => {
  assert.equal(
    migrationDigest('abc'),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  );
  assert.equal(migrationDigest('first\r\n'), first.sha256);
  assert.notEqual(migrationDigest('first \n'), first.sha256);
  assert.notEqual(migrationDigest('first'), first.sha256);
  assert.doesNotThrow(() =>
    validateMigrationRegistry(
      [first, second],
      new Map([
        ['0001-baseline.ts', 'first\r\n'],
        ['0002-add-todos.ts', 'second\r\n'],
      ]),
    ),
  );
});

test('invalid or empty migration names and registry are rejected', () => {
  assert.throws(() => validateMigrationRegistry([], files), /Empty migration registry/);
  for (const name of ['001-baseline', '0001_Baseline', '0001-baseline\n', '0001-Baseline']) {
    assert.throws(
      () => validateMigrationRegistry([entry(name, 'first\n')], files),
      /Invalid migration name/,
    );
  }
});

test('duplicate names and numeric identifiers are rejected', () => {
  for (const duplicate of [first, entry('0001-other', 'second\n')]) {
    assert.throws(
      () => validateMigrationRegistry([first, duplicate], files),
      /Duplicate migration identifier/,
    );
  }
});

test('out-of-order or skipped migration identifiers are rejected', () => {
  for (const entries of [
    [second, first],
    [first, entry('0003-skip', 'third\n')],
  ]) {
    assert.throws(
      () => validateMigrationRegistry(entries, files),
      /Migration sequence must be contiguous/,
    );
  }
});

test('missing and unregistered migration files are rejected', () => {
  assert.throws(
    () => validateMigrationRegistry([first, second], new Map([['0001-baseline.ts', 'first\n']])),
    /Missing migration file/,
  );
  assert.throws(() => validateMigrationRegistry([first], files), /Unregistered migration file/);
  assert.throws(
    () => validateMigrationRegistry([first, second], new Map([...files, ['untracked.js', 'x']])),
    /Unregistered migration file/,
  );
});

test('changed migration sources and malformed checksums are rejected', () => {
  assert.throws(
    () =>
      validateMigrationRegistry(
        [first, second],
        new Map([...files, ['0001-baseline.ts', 'changed\n']]),
      ),
    /Migration checksum mismatch/,
  );
  assert.throws(
    () => validateMigrationRegistry([{ ...first, sha256: 'invalid' }, second], files),
    /Migration checksum mismatch/,
  );
});

test('migration 0004 is registered in transactional mode', () => {
  const migration = getVerifiedMigrations().find(
    ({ name }) => name === '0004-add-todo-description',
  );
  assert.equal(migration?.mode, 'transactional');
});
