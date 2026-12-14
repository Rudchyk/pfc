import { liveResponse } from '@/features/health/probes';

export const dynamic = 'force-dynamic';

export function GET() {
  return liveResponse();
}
