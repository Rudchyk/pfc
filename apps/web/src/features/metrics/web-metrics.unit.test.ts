import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWebMetrics, metricsResponse } from './web-metrics.ts';

test('scrape reflects fresh readiness without exposing dependency errors', async () => {
  let state = true;
  const metrics = createWebMetrics(async () => {
    if (!state) throw new Error('private database credentials');
    return state;
  }, false);
  const response = await metricsResponse(metrics);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('content-type'), 'text/plain; version=0.0.4; charset=utf-8');
  assert.match(await response.text(), /^pfc_web_ready 1$/m);
  state = false;
  const unavailable = await metricsResponse(metrics);
  assert.equal(unavailable.status, 200);
  const text = await unavailable.text();
  assert.match(text, /^pfc_web_ready 0$/m);
  assert.doesNotMatch(text, /private database credentials/);
  state = true;
  assert.match(await metrics.scrape(), /^pfc_web_ready 1$/m);
});

test('counts controlled errors using only the fixed context label set', async () => {
  const metrics = createWebMetrics(async () => true, false);
  const first = await metrics.scrape();
  assert.match(first, /^# TYPE pfc_web_request_errors_total counter$/m);
  for (const kind of ['render', 'route', 'action', 'proxy', 'other']) {
    assert.ok(first.includes(`pfc_web_request_errors_total{kind="${kind}"} 0`));
  }
  metrics.recordRequestError('render');
  metrics.recordRequestError('render');
  metrics.recordRequestError('action');
  for (let i = 0; i < 100; i++) metrics.recordRequestError(`private-path-${i}`);
  const result = await metrics.scrape();
  assert.match(result, /^pfc_web_request_errors_total\{kind="render"\} 2$/m);
  assert.match(result, /^pfc_web_request_errors_total\{kind="action"\} 1$/m);
  assert.match(result, /^pfc_web_request_errors_total\{kind="other"\} 100$/m);
  assert.equal(result.match(/^pfc_web_request_errors_total\{/gm)?.length, 5);
  assert.doesNotMatch(result, /private-path/);
});

test('coalesces simultaneous scrapes and refreshes subsequent ones', async () => {
  let calls = 0;
  let finish!: (value: boolean) => void;
  const metrics = createWebMetrics(() => {
    calls++;
    return new Promise((resolve) => {
      finish = resolve;
    });
  }, false);
  const first = metrics.scrape();
  const second = metrics.scrape();
  assert.equal(first, second);
  await Promise.resolve();
  assert.equal(calls, 1);
  finish(true);
  assert.match(await first, /^pfc_web_ready 1$/m);
  const next = metrics.scrape();
  await Promise.resolve();
  assert.equal(calls, 2);
  finish(false);
  assert.match(await next, /^pfc_web_ready 0$/m);
});

test('collection failures return a sanitized non-cacheable failure', async () => {
  const response = await metricsResponse({
    contentType: 'text/plain; version=0.0.4; charset=utf-8',
    scrape: async () => {
      throw new Error('private collector detail');
    },
  });
  assert.equal(response.status, 503);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(await response.text(), 'Metrics unavailable\n');
});

test('runtime collection has the expected metric types and a bounded exposition', async () => {
  const metrics = createWebMetrics(async () => false);
  const result = await metrics.scrape();
  const expected = {
    process_start_time_seconds: 'gauge',
    process_cpu_seconds_total: 'counter',
    process_resident_memory_bytes: 'gauge',
    nodejs_heap_size_used_bytes: 'gauge',
    nodejs_heap_size_total_bytes: 'gauge',
    nodejs_eventloop_lag_p99_seconds: 'gauge',
    nodejs_gc_duration_seconds: 'histogram',
    pfc_web_ready: 'gauge',
    pfc_web_request_errors_total: 'counter',
    ...(process.platform === 'linux'
      ? { process_open_fds: 'gauge', process_max_fds: 'gauge' }
      : {}),
  };
  for (const [name, type] of Object.entries(expected)) {
    assert.ok(result.includes(`# TYPE ${name} ${type}\n`), name);
  }
  assert.match(result, /^process_resident_memory_bytes [1-9]\d*$/m);
  assert.match(result, /^nodejs_heap_size_used_bytes [1-9]\d*$/m);
  assert.match(result, /^process_cpu_seconds_total [\d.e+-]+$/m);
  const samples = result.split('\n').filter((line) => line && !line.startsWith('#'));
  assert.ok(samples.length <= 100, `${samples.length} samples`);
  assert.ok(Buffer.byteLength(result) <= 16 * 1024);
  assert.doesNotMatch(result, /\b(?:path|url|query|user_id|session_id|trace_id|digest)=/);
  assert.doesNotMatch(result, /^up /m);
});
