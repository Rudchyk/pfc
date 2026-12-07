import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../../../public/sw.js', import.meta.url), 'utf8');
const offline = 'https://example.test/pwa/offline.html';
const own = 'pfc-pwa-offline-v1';
const origin = 'https://example.test';

type WorkerEvent = {
  request?: { url: string; method: string; mode: string };
  waitUntil(p: Promise<unknown>): void;
  respondWith(p: Promise<Response>): void;
};
function worker() {
  const listeners = new Map<string, (event: WorkerEvent) => void>();
  const entries = new Map<string, Response>();
  const deleted: string[] = [];
  const requests: { input: unknown; init: unknown }[] = [];
  let fail = false;
  let status = 200;
  let claimed = false;
  const cache = {
    put: async (key: string, response: Response) => {
      entries.set(String(key), response);
    },
    match: async (key: string) => entries.get(String(key)),
  };
  runInNewContext(source, {
    self: {
      location: { origin },
      clients: {
        claim: async () => {
          claimed = true;
        },
      },
      addEventListener: (type: string, fn: (event: WorkerEvent) => void) => listeners.set(type, fn),
    },
    caches: {
      open: async (name: string) => {
        assert.equal(name, own);
        return cache;
      },
      keys: async () => [own, 'pfc-pwa-offline-v0', 'other-app-cache'],
      delete: async (name: string) => deleted.push(name),
    },
    Request: class {
      url: string;
      init: unknown;
      constructor(url: string, init: unknown) {
        this.url = String(url);
        this.init = init;
      }
    },
    Response,
    URL,
    fetch: async (input: unknown, init: unknown) => {
      requests.push({ input, init });
      if (fail) throw new Error('offline');
      return new Response('network', { status, headers: { 'content-type': 'text/html' } });
    },
  });
  const dispatch = (type: string, request?: WorkerEvent['request']) => {
    let result: Promise<unknown> | undefined;
    listeners.get(type)!({
      request,
      waitUntil(p) {
        result = p;
      },
      respondWith(p) {
        result = p;
      },
    });
    return result;
  };
  return {
    entries,
    deleted,
    requests,
    dispatch,
    goOffline: () => {
      fail = true;
    },
    claimed: () => claimed,
    setStatus: (value: number) => {
      status = value;
    },
  };
}

test('installs only the dedicated public offline document and deletes only obsolete owned caches', async () => {
  const w = worker();
  await w.dispatch('install');
  assert.deepEqual([...w.entries.keys()], [offline]);
  const request = w.requests[0]?.input as {
    url: string;
    init: { credentials: string; redirect: string };
  };
  assert.equal(request.url, offline);
  assert.equal(request.init.credentials, 'omit');
  assert.equal(request.init.redirect, 'error');
  await w.dispatch('activate');
  assert.deepEqual(w.deleted, ['pfc-pwa-offline-v0']);
  assert.equal(w.claimed(), true);
});

test('only failed same-origin GET document navigation gets the cached fallback; no application caching', async () => {
  const w = worker();
  await w.dispatch('install');
  const navigation = { method: 'GET', mode: 'navigate', url: origin + '/' };
  const online = (await w.dispatch('fetch', navigation)) as Response;
  assert.equal(await online.text(), 'network');
  assert.equal((w.requests.at(-1)?.init as { cache: string }).cache, 'no-store');
  w.goOffline();
  const fallback = await w.dispatch('fetch', navigation);
  assert.equal(fallback, w.entries.get(offline));
  for (const request of [
    { ...navigation, method: 'POST' },
    { ...navigation, mode: 'cors' },
    { ...navigation, url: origin + '/api/analytics/config' },
    { ...navigation, url: origin + '/_next/static/chunk.js' },
    { ...navigation, url: 'https://example.org/' },
  ])
    assert.equal(w.dispatch('fetch', request), undefined);
  assert.deepEqual([...w.entries.keys()], [offline]);
});

test('installation fails if the fallback cannot be fetched; existing caches are not removed', async () => {
  const w = worker();
  w.setStatus(404);
  await assert.rejects(w.dispatch('install')!, /Offline document unavailable/);
  assert.equal(w.entries.size, 0);
  assert.deepEqual(w.deleted, []);
  assert.equal(w.claimed(), false);
});

test('passes HTTP errors through online and returns an explicit 503 if the offline cache is evicted', async () => {
  const w = worker();
  await w.dispatch('install');
  const request = { method: 'GET', mode: 'navigate', url: origin + '/' };
  w.setStatus(503);
  const error = (await w.dispatch('fetch', request)) as Response;
  assert.equal(error.status, 503);
  assert.equal(await error.text(), 'network');
  w.entries.clear();
  w.goOffline();
  const fallback = (await w.dispatch('fetch', request)) as Response;
  assert.equal(fallback.status, 503);
  assert.match(await fallback.text(), /Немає з’єднання/);
});
