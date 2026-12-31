import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { csvField } from './release-storage.mjs';
import { releaseIdentity } from './write-release-identity.mjs';
import { requireLocalDocker } from './docker-local.mjs';

const maxArchiveBytes = 16 * 1024 * 1024;
const blockSize = 512;
const runtimeImage = 'nginx:1.30.9-alpine3.24';

// A deliberately narrow reader for the short-name GNU/USTAR archives emitted by
// the static builder. No external tar extraction, links, PAX paths, or arbitrary paths.
function requireArchive(condition, reason) {
  if (!condition) throw new Error('Invalid static release archive: ' + reason);
}

function octal(field) {
  const value = field
    .toString('latin1')
    .replace(/[\0 ]+$/g, '')
    .trimStart();
  requireArchive(/^[0-7]+$/.test(value), 'invalid tar numeric field');
  const number = Number.parseInt(value, 8);
  requireArchive(Number.isSafeInteger(number), 'tar numeric field exceeds limit');
  return number;
}

function tarName(header) {
  const name = header.subarray(0, 100);
  const end = name.indexOf(0);
  requireArchive(end > 0 && name.subarray(end).every((byte) => byte === 0), 'invalid tar name');
  return name.subarray(0, end).toString('latin1');
}

export function readStaticArchive(archive, app, revision, release, digest) {
  const info = lstatSync(archive);
  requireArchive(
    info.isFile() && info.size > 0 && info.size <= maxArchiveBytes,
    'archive size/type',
  );
  const bytes = readFileSync(archive);
  requireArchive(bytes.length <= maxArchiveBytes, 'archive size');
  requireArchive(createHash('sha256').update(bytes).digest('hex') === digest, 'checksum changed');
  let tar;
  try {
    tar = gunzipSync(bytes, { maxOutputLength: maxArchiveBytes });
  } catch {
    throw new Error('Invalid static release archive: compressed format or expanded size');
  }
  requireArchive(tar.length % blockSize === 0, 'incomplete tar blocks');
  const expectedFiles = new Set([
    'release.json',
    ...app.requiredFiles.map((f) => `${app.documentRoot}/${f}`),
  ]);
  const expectedDirs = new Set(['.']);
  for (const file of expectedFiles) {
    let parent = file;
    while (parent.includes('/')) {
      parent = parent.slice(0, parent.lastIndexOf('/'));
      expectedDirs.add(parent);
    }
  }
  const files = new Map();
  const dirs = new Set();
  let offset = 0;
  while (offset + blockSize <= tar.length) {
    const header = tar.subarray(offset, offset + blockSize);
    if (header.every((byte) => byte === 0)) break;
    const magic = header.subarray(257, 265).toString('latin1');
    requireArchive(
      magic === 'ustar  \0' ||
        (magic === 'ustar\0' + '00' && header.subarray(345, 500).every((byte) => byte === 0)),
      'unsupported tar format or prefix',
    );
    const sum = header.reduce(
      (total, byte, index) => total + (index >= 148 && index < 156 ? 32 : byte),
      0,
    );
    requireArchive(sum === octal(header.subarray(148, 156)), 'tar header checksum');
    requireArchive(
      header.subarray(157, 257).every((byte) => byte === 0),
      'tar link',
    );
    const size = octal(header.subarray(124, 136));
    requireArchive(
      size <= maxArchiveBytes && offset + blockSize + size <= tar.length,
      'member size',
    );
    const type = header[156];
    let name = tarName(header);
    if (name === './') name = '.';
    else if (name.startsWith('./')) name = name.slice(2);
    if (type === 53 && name.endsWith('/')) name = name.slice(0, -1);
    requireArchive(!files.has(name) && !dirs.has(name), 'duplicate member');
    if (type === 53) {
      requireArchive(size === 0 && expectedDirs.has(name), 'unexpected directory');
      dirs.add(name);
    } else {
      requireArchive(
        (type === 48 || type === 0) && size > 0 && expectedFiles.has(name),
        'unexpected or nonregular file',
      );
      files.set(name, tar.subarray(offset + blockSize, offset + blockSize + size));
    }
    offset += blockSize + Math.ceil(size / blockSize) * blockSize;
  }
  requireArchive(
    tar.length - offset >= 2 * blockSize && tar.subarray(offset).every((byte) => byte === 0),
    'invalid tar terminator',
  );
  requireArchive(
    files.size === expectedFiles.size && dirs.size === expectedDirs.size,
    'missing required members',
  );
  const identity = JSON.stringify(releaseIdentity(app.name, revision, release)) + '\n';
  requireArchive(
    files.get('release.json').equals(Buffer.from(identity)),
    'embedded identity mismatch',
  );
  return files;
}

// Local static rehearsal, not the Shared production vhost. The mount contains only
// the verified payload and this trusted config; the metadata sits above the root.
export const staticNginxConfig = `
worker_processes 1;
pid /tmp/nginx.pid;
error_log /dev/stderr warn;
events { worker_connections 256; }
http {
  include /etc/nginx/mime.types;
  default_type application/octet-stream;
  access_log /dev/stdout;
  server_tokens off;
  client_body_temp_path /tmp/client_body;
  proxy_temp_path /tmp/proxy;
  fastcgi_temp_path /tmp/fastcgi;
  uwsgi_temp_path /tmp/uwsgi;
  scgi_temp_path /tmp/scgi;
  server {
    listen 8080;
    server_name _;
    root /release/site;
    index index.html;
    autoindex off;
    absolute_redirect off;
    add_header X-Robots-Tag "noindex, nofollow" always;
    add_header Cache-Control "no-store" always;
    add_header X-Content-Type-Options "nosniff" always;
    if ($request_method !~ ^(GET|HEAD)$) { return 405; }
    error_page 404 /404.html;
    location = /404.html { internal; }
    location ~ /\\. { return 404; }
    location / { try_files $uri $uri/ =404; }
  }
}
`;

function localDocker() {
  requireLocalDocker((args) => {
    const result = spawnSync('docker', args, {
      encoding: 'utf8',
      shell: false,
      timeout: 15000,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (result.error || result.status !== 0)
      throw new Error('Cannot inspect local Docker context.');
    return result.stdout.trim();
  });
}

export function startStaticRelease(
  root,
  app,
  options,
  name,
  release,
  run,
  assertDaemon = localDocker,
) {
  const files = readStaticArchive(
    join(release.directory, app.artifactName),
    app,
    release.revision,
    name,
    release.digest,
  );
  assertDaemon();
  const temporary = mkdtempSync(join(tmpdir(), 'pfc-static-runtime-'));
  try {
    // The parent stays private; the bind-mounted subdirectory is traversable by the
    // container's unprivileged uid and all file bytes are identical to the archive.
    const payload = join(temporary, 'payload');
    mkdirSync(payload, { mode: 0o755 });
    chmodSync(payload, 0o755);
    for (const [file, bytes] of files) {
      const path = join(payload, file);
      mkdirSync(dirname(path), { recursive: true, mode: 0o755 });
      for (let dir = dirname(path); dir !== payload; dir = dirname(dir)) chmodSync(dir, 0o755);
      writeFileSync(path, bytes, { flag: 'wx', mode: 0o644 });
      chmodSync(path, 0o644);
    }
    writeFileSync(join(payload, 'nginx.conf'), staticNginxConfig, { flag: 'wx', mode: 0o644 });
    chmodSync(join(payload, 'nginx.conf'), 0o644);
    const args = [
      'run',
      '--rm',
      '--init',
      '--user',
      '101:101',
      '--platform',
      'linux/amd64',
      '--read-only',
      '--cap-drop',
      'ALL',
      '--security-opt',
      'no-new-privileges:true',
      '--tmpfs',
      '/tmp:rw,noexec,nosuid,nodev,mode=1777,size=16m',
      '--label',
      'pfc.release.app=' + app.name,
      '--label',
      'pfc.release.name=' + name,
      '--label',
      'pfc.release.revision=' + release.revision,
      '--label',
      'pfc.release.sha256=' + release.digest,
      '--label',
      'pfc.release.profile=static',
      '--label',
      'pfc.release.port=' + options.port,
      '--publish',
      '127.0.0.1:' + options.port + ':' + app.internalPort,
      '--mount',
      'type=bind,' + csvField('source=' + payload) + ',target=/release,readonly',
      '--entrypoint',
      'nginx',
      runtimeImage,
      '-c',
      '/release/nginx.conf',
      '-g',
      'daemon off;',
    ];
    console.log(
      '[PASS] Release verified: ' + release.revision + ' (' + app.name + '/' + name + ')',
    );
    console.log(
      'Starting http://127.0.0.1:' + options.port + ' (runtime: static). Ctrl+C to stop.',
    );
    run(args, { cwd: root });
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}
