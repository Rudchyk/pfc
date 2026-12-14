import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createReadinessProbe, liveResponse, readyResponse } from './probes.ts';

test('liveness has no dependency and cannot be cached', async () => {
  const result = liveResponse();
  assert.equal(result.status, 200);
  assert.equal(result.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await result.json(), { status: 'live' });
});

test('readiness returns only sanitized state and never caches the HTTP response', async () => {
  for (const [check, status] of [
    [async () => true, 200],
    [async () => false, 503],
    [
      async () => {
        throw new Error('secret');
      },
      503,
    ],
  ] as const) {
    const result = await readyResponse(check);
    assert.equal(result.status, status);
    assert.equal(result.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await result.json(), { status: status === 200 ? 'ready' : 'not_ready' });
  }
});

test('shares an in-flight probe, then checks again after the short TTL', async () => {
  let calls = 0;
  let time = 0;
  let finish!: (ready: boolean) => void;
  const probe = createReadinessProbe(
    () => {
      calls++;
      return new Promise((resolve) => {
        finish = resolve;
      });
    },
    () => time,
  );
  const first = probe();
  const second = probe();
  await Promise.resolve();
  assert.equal(calls, 1);
  finish(false);
  assert.deepEqual(await Promise.all([first, second]), [false, false]);
  assert.equal(await probe(), false);
  time = 1000;
  const next = probe();
  await Promise.resolve();
  assert.equal(calls, 2);
  finish(true);
  assert.equal(await next, true);
});

test('a stalled check times out without opening more dependency connections', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let calls = 0;
  const probe = createReadinessProbe(() => {
    calls++;
    return new Promise(() => {});
  });
  const first = probe();
  await Promise.resolve();
  t.mock.timers.tick(2000);
  assert.equal(await first, false);
  const second = probe();
  t.mock.timers.tick(2000);
  assert.equal(await second, false);
  assert.equal(calls, 1);
});
