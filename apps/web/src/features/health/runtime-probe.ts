import { probeRuntimeDatabase } from '@pfc/db';
import { createReadinessProbe } from './probes.ts';

// Next.js may load separate route bundles in the same Node process.
const state = globalThis as typeof globalThis & {
  pfcWebReadinessProbe?: ReturnType<typeof createReadinessProbe>;
};

export function runtimeReadinessProbe() {
  return (state.pfcWebReadinessProbe ??= createReadinessProbe(() =>
    probeRuntimeDatabase(process.env),
  ))();
}
