import { webMetrics } from '@/features/metrics/runtime';
import { metricsResponse } from '@/features/metrics/web-metrics';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export function GET() {
  return metricsResponse(webMetrics());
}
