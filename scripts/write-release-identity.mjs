import { accessSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { releaseApp } from './release-apps.mjs';

export function writeReleaseIdentity(output, entrypoint, appName, revision, release) {
  const app = releaseApp(appName);
  if (
    output !== app.buildOutput ||
    entrypoint !== app.entrypoint ||
    !/^[a-f0-9]{40}$/.test(revision) ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z_[a-f0-9]{12}$/.test(release) ||
    !release.endsWith('_' + revision.slice(0, 12))
  ) {
    throw new Error('Invalid release identity.');
  }
  const server = join(output, entrypoint);
  accessSync(server);
  writeFileSync(
    join(dirname(server), 'release.json'),
    JSON.stringify({ app: appName, revision, release }) + '\n',
    { flag: 'wx', mode: 0o444 },
  );
}

if (import.meta.main) writeReleaseIdentity(...process.argv.slice(2));
