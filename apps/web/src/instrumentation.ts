import type { Instrumentation } from 'next';

export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { webMetrics } = await import('./features/metrics/runtime');
    webMetrics();
  }
}

export const onRequestError: Instrumentation.onRequestError = async (_error, _request, context) => {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { webMetrics } = await import('./features/metrics/runtime');
    // Never collect request paths, headers, error messages or digests as labels.
    webMetrics().recordRequestError(context.routeType);
  }
};
