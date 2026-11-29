import assert from 'node:assert/strict';
import { test } from 'node:test';

import { devArguments, parseInvocation } from './dev-web.mjs';

test('both development modes default to port 3000', () => {
  assert.equal(parseInvocation(['working']).port, 3000);
  assert.equal(parseInvocation(['branch', '--branch=feat/11-todo-crud']).port, 3000);
});

test('explicit ports are forwarded to Next through Turbo', () => {
  const working = parseInvocation(['working', '--port=31071']);
  const branch = parseInvocation(['branch', '--branch=feat/11-todo-crud', '--port', '31071']);
  assert.equal(working.port, 31071);
  assert.equal(branch.port, 31071);
  assert.equal(branch.branch, 'feat/11-todo-crud');
  assert.deepEqual(devArguments(branch.port).slice(1), [
    'run',
    'dev',
    '--filter=@pfc/web',
    '--',
    '--hostname',
    'localhost',
    '--port',
    '31071',
  ]);
  assert.equal(parseInvocation(['working', '--port=1024']).port, 1024);
  assert.equal(parseInvocation(['working', '--port=65535']).port, 65535);
});

test('invalid, missing and repeated options fail before launching', () => {
  for (const port of ['', '0', '1023', '65536', 'abc', '03000', '3000.5', '3000\n']) {
    assert.throws(() => parseInvocation(['working', '--port=' + port]));
    assert.throws(() =>
      parseInvocation(['branch', '--branch=feat/11-todo-crud', '--port=' + port]),
    );
  }
  assert.throws(() => parseInvocation(['working', '--port']));
  assert.throws(() => parseInvocation(['working', '--port=3000', '--port=31071']));
  assert.throws(() => parseInvocation(['working', '--branch=feat/11-todo-crud']));
  assert.throws(() => parseInvocation(['branch', '--port=31071']));
  assert.throws(() => parseInvocation(['branch', '--branch=']));
  assert.throws(() => parseInvocation(['working', '--unknown']));
});
