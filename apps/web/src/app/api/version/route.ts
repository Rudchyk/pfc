import { versionResponse } from '@/features/health/version';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export function GET() {
  return versionResponse();
}
