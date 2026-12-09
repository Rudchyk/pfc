import { runtimeReadinessProbe } from '../health/runtime-probe.ts';
import { createWebMetrics } from './web-metrics.ts';

const state = globalThis as typeof globalThis & {
  pfcWebMetrics?: ReturnType<typeof createWebMetrics>;
};

export function webMetrics() {
  return (state.pfcWebMetrics ??= createWebMetrics(runtimeReadinessProbe));
}
