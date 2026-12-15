import { accessSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { releaseApp } from './release-apps.mjs';

export function releaseIdentity(appName, revision, release) {
  releaseApp(appName);
  if (
    !/^[a-f0-9]{40}$/.test(revision) ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z_[a-f0-9]{12}$/.test(release) ||
    !release.endsWith('_' + revision.slice(0, 12))
  ) {
    throw new Error('Invalid release identity.');
  }
  return { app: appName, revision, release };
}

export function writeReleaseIdentity(output, entrypoint, appName, revision, release) {
  const app = releaseApp(appName);
  if (app.kind !== 'node' || output !== app.buildOutput || entrypoint !== app.entrypoint) {
    throw new Error('Invalid release identity.');
  }
  const identity = releaseIdentity(appName, revision, release);
  const server = join(output, entrypoint);
  accessSync(server);
  writeFileSync(join(dirname(server), 'release.json'), JSON.stringify(identity) + '\n', {
    flag: 'wx',
    mode: 0o444,
  });
}

if (import.meta.main) writeReleaseIdentity(...process.argv.slice(2));
