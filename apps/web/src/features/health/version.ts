import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export function versionResponse(
  read = () => readFileSync(join(process.cwd(), 'release.json'), 'utf8'),
) {
  const headers = { 'Cache-Control': 'no-store' };
  try {
    const value: unknown = JSON.parse(read());
    if (!value || typeof value !== 'object') throw new Error();
    const { app, revision, release } = value as Record<string, unknown>;
    if (
      app !== 'web' ||
      typeof revision !== 'string' ||
      !/^[a-f0-9]{40}$/.test(revision) ||
      typeof release !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z_[a-f0-9]{12}$/.test(release) ||
      !release.endsWith('_' + revision.slice(0, 12))
    ) {
      throw new Error();
    }
    return Response.json({ app, revision, release }, { headers });
  } catch {
    return Response.json({ status: 'unavailable' }, { status: 503, headers });
  }
}
