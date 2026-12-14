import { collectDefaultMetrics, Counter, Gauge, Registry } from '@prometheus-io/client';

const errorKinds = ['render', 'route', 'action', 'proxy', 'other'] as const;
type ErrorKind = (typeof errorKinds)[number];

// Keep the exported contract explicit. The CPU-user and event-loop-lag collectors
// also update the CPU total and p99 respectively, so retain their own samples.
const runtimeMetricNames = new Set([
  'process_start_time_seconds',
  'process_cpu_user_seconds_total',
  'process_cpu_system_seconds_total',
  'process_cpu_seconds_total',
  'process_resident_memory_bytes',
  'process_open_fds',
  'process_max_fds',
  'nodejs_heap_size_used_bytes',
  'nodejs_heap_size_total_bytes',
  'nodejs_eventloop_lag_seconds',
  'nodejs_eventloop_lag_p99_seconds',
  'nodejs_gc_duration_seconds',
]);

export function createWebMetrics(checkReady: () => Promise<boolean>, includeRuntime = true) {
  const registry = new Registry();
  if (includeRuntime) {
    collectDefaultMetrics({ register: registry });
    for (const metric of registry.getMetricsAsArray()) {
      if (!runtimeMetricNames.has(metric.name)) registry.removeSingleMetric(metric.name);
    }
  }

  const ready = new Gauge({
    name: 'pfc_web_ready',
    help: 'Whether the web application passed its critical dependency readiness check (1 or 0).',
    registers: [registry],
  });
  const errors = new Counter<'kind'>({
    name: 'pfc_web_request_errors_total',
    help: 'Server error notifications captured by Next.js, grouped by fixed request context.',
    labelNames: ['kind'],
    registers: [registry],
  });
  for (const kind of errorKinds) errors.labels(kind).inc(0);

  let pending: Promise<string> | undefined;

  async function collect() {
    ready.set(
      (await Promise.resolve()
        .then(checkReady)
        .catch(() => false))
        ? 1
        : 0,
    );
    return registry.metrics();
  }

  return {
    recordRequestError(kind: string) {
      const normalized: ErrorKind = errorKinds.find((known) => known === kind) ?? 'other';
      errors.labels(normalized).inc();
    },
    scrape() {
      // Concurrent scrapes share one collection, including the readiness check.
      return (pending ??= collect().finally(() => {
        pending = undefined;
      }));
    },
    contentType: registry.contentType,
  };
}

export async function metricsResponse(
  metrics: Pick<ReturnType<typeof createWebMetrics>, 'scrape' | 'contentType'>,
) {
  const headers = { 'Cache-Control': 'no-store' };
  try {
    return new Response(await metrics.scrape(), {
      headers: { ...headers, 'Content-Type': metrics.contentType },
    });
  } catch {
    return new Response('Metrics unavailable\n', {
      status: 503,
      headers: { ...headers, 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
}
