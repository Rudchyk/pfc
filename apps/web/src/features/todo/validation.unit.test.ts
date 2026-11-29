import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseTodoMutation } from './validation.ts';

const id = 'f1ac5723-6bb6-48a3-a02a-39bdcba1cc01';

test('create trims a valid title and preserves category code', () => {
  assert.deepEqual(
    parseTodoMutation({ type: 'create', title: '  Купити ноутбук  ', categoryCode: 'electronics' }),
    { type: 'create', title: 'Купити ноутбук', categoryCode: 'electronics' },
  );
});

test('create accepts the title length boundaries', () => {
  for (const title of ['a', 'a'.repeat(255)]) {
    assert.deepEqual(parseTodoMutation({ type: 'create', title, categoryCode: 'other' }), {
      type: 'create',
      title,
      categoryCode: 'other',
    });
  }
});

test('create rejects invalid titles and category code formats', () => {
  for (const title of ['', '   ', 'a'.repeat(256), 'a\0b', null, 123]) {
    assert.equal(parseTodoMutation({ type: 'create', title, categoryCode: 'other' }), null);
  }
  for (const categoryCode of [
    undefined,
    null,
    '',
    ' Other',
    'other ',
    'A',
    '-other',
    'home--garden',
    'a'.repeat(65),
  ]) {
    assert.equal(parseTodoMutation({ type: 'create', title: 'Task', categoryCode }), null);
  }
});

test('edit requires a valid identity and accepts valid changes', () => {
  assert.deepEqual(
    parseTodoMutation({ type: 'edit', id, title: ' Task ', categoryCode: 'home-garden' }),
    { type: 'edit', id, title: 'Task', categoryCode: 'home-garden' },
  );
  for (const invalidId of [undefined, null, '', 'invalid', id + '\n']) {
    assert.equal(
      parseTodoMutation({ type: 'edit', id: invalidId, title: 'Task', categoryCode: 'other' }),
      null,
    );
  }
  assert.equal(parseTodoMutation({ type: 'edit', id, title: 'Task' }), null);
});

test('completion accepts only boolean status and valid identity', () => {
  for (const completed of [true, false]) {
    assert.deepEqual(parseTodoMutation({ type: 'complete', id, completed }), {
      type: 'complete',
      id,
      completed,
    });
  }
  for (const completed of [undefined, null, 'true', 1]) {
    assert.equal(parseTodoMutation({ type: 'complete', id, completed }), null);
  }
  assert.equal(parseTodoMutation({ type: 'complete', id: 'invalid', completed: true }), null);
});

test('delete requires a valid identity; unknown input is rejected', () => {
  assert.deepEqual(parseTodoMutation({ type: 'delete', id }), { type: 'delete', id });
  assert.equal(parseTodoMutation({ type: 'delete', id: 'invalid' }), null);
  for (const value of [undefined, null, [], 'delete', 1, {}, { type: 'unknown', id }]) {
    assert.equal(parseTodoMutation(value), null);
  }
});
