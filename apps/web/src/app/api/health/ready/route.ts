import { probeRuntimeDatabase } from '@pfc/db';
import { createReadinessProbe, readyResponse } from '@/features/health/probes';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const probe = createReadinessProbe(() => probeRuntimeDatabase(process.env));

export function GET() {
  return readyResponse(probe);
}
