import { resolveAnalyticsConfig } from '@/features/analytics/config';

export const dynamic = 'force-dynamic';

export function GET() {
  return Response.json(
    resolveAnalyticsConfig(process.env.GA4_MODE, process.env.GA4_MEASUREMENT_ID),
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
