import { readyResponse } from '@/features/health/probes';
import { runtimeReadinessProbe } from '@/features/health/runtime-probe';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export function GET() {
  return readyResponse(runtimeReadinessProbe);
}
