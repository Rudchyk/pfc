import {
  chmodSync,
  constants,
  copyFileSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { releaseApp } from './release-apps.mjs';
import { releaseIdentity } from './write-release-identity.mjs';

// A concrete reference app declares the entire publication surface. New routes/assets
// require an explicit contract change; a stray config, runtime file or link fails closed.
function verifyStaticOutput(output, required) {
  const found = new Set();
  function visit(directory, relative = '') {
    if (!lstatSync(directory).isDirectory()) throw new Error('Invalid static output directory.');
    for (const name of readdirSync(directory)) {
      const path = relative ? `${relative}/${name}` : name;
      const absolute = join(directory, name);
      const info = lstatSync(absolute);
      if (info.isDirectory() && required.some((file) => file.startsWith(path + '/'))) {
        visit(absolute, path);
      } else if (info.isFile() && info.size > 0 && required.includes(path)) {
        found.add(path);
      } else {
        throw new Error('Unexpected or invalid static output entry: ' + path);
      }
    }
  }
  visit(output);
  if (found.size !== required.length) throw new Error('Missing required static output.');
}

export function prepareStaticRelease(output, appName, revision, release, destination) {
  const app = releaseApp(appName);
  if (app.kind !== 'static' || output !== app.buildOutput || !destination) {
    throw new Error('Invalid static release contract.');
  }
  const identity = releaseIdentity(appName, revision, release);
  const source = resolve(output);
  const target = resolve(destination);
  verifyStaticOutput(source, app.requiredFiles);

  // The new payload contains only verified static files, and the identity is deliberately
  // outside the HTTP document root. Never copy the source workspace or a runtime environment.
  mkdirSync(target);
  for (const file of app.requiredFiles) {
    const path = join(target, app.documentRoot, file);
    mkdirSync(dirname(path), { recursive: true });
    copyFileSync(join(source, file), path, constants.COPYFILE_EXCL);
    chmodSync(path, 0o444);
  }
  writeFileSync(join(target, 'release.json'), JSON.stringify(identity) + '\n', {
    flag: 'wx',
    mode: 0o444,
  });
}

if (import.meta.main) prepareStaticRelease(...process.argv.slice(2));
