import { resolveMeasurementId } from '@/features/analytics/config';

export const dynamic = 'force-dynamic';

export function GET() {
  return Response.json(
    { measurementId: resolveMeasurementId(process.env.GA4_MEASUREMENT_ID) },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
