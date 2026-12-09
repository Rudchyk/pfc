import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../infra/bootstrap.sh', import.meta.url));
const linux = { skip: process.platform !== 'linux' && 'Bootstrap targets Linux only' };
const args = ['--environment=production', '--app=web', '--port=7100', '--check'];

function shell(code, ...parameters) {
  return spawnSync('bash', ['-c', `source "$1"; shift; ${code}`, 'bash', script, ...parameters], {
    encoding: 'utf8',
  });
}

function assertFailure(result, message) {
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, message);
}

test('bootstrap accepts stable Node within the approved major and minimum', linux, () => {
  for (const version of ['v24.23.0', 'v24.23.1', 'v24.24.0'])
    assert.equal(shell('node_supported "$1" 24.23.0', version).status, 0);
  for (const version of [
    'v24.20.0',
    'v24.22.9',
    'v25.0.0',
    'v23.99.0',
    'v24.23.0-rc.1',
    'v24.023.0',
    '24.23.0',
    'v24.23.0\n',
  ])
    assert.equal(shell('node_supported "$1" 24.23.0', version).status, 1);
});

test('bootstrap has an explicit approved app, target port and mode', linux, () => {
  const result = shell('parse_args "$@"; printf "%s %s %s" "$app" "$port" "$mode"', ...args);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, 'web 7100 --check');
  for (const options of [
    ['--environment=production', '--app=admin', '--port=7100', '--check'],
    ['--environment=production', '--app=web', '--port=1023', '--apply'],
    ['--environment=production', '--app=web', '--port=65536', '--apply'],
    ['--environment=production', '--app=web', '--port=07100', '--apply'],
    ['--environment=production', '--app=web', '--port=7e3', '--apply'],
    ['--environment=production', '--app=web', '--port=7100'],
    ['--app=', ...args],
    [...args, '--apply'],
    [...args, '--environment=staging'],
    ['--app=web', '--port=7100', '--check'],
    ['--environment=unknown', '--app=web', '--port=7100', '--check'],
    [...args, '--port=7101'],
    [...args, '--root=/tmp'],
  ]) {
    assertFailure(shell('parse_args "$@"', ...options), /PFC bootstrap:/);
  }
});

test('bootstrap refuses occupied ports and listener inspection failures', linux, () => {
  assert.equal(shell('port=7100; ss() { :; }; check_port').status, 0);
  assertFailure(
    shell('port=7100; ss() { printf "LISTEN 0 10 0.0.0.0:7100"; }; check_port'),
    /already listening/,
  );
  assertFailure(shell('port=7100; ss() { return 1; }; check_port'), /Unable to inspect/);
});

test('bootstrap refuses existing service conflicts and accepts an absent unit', linux, () => {
  const base = 'service=pfc-web.service; unit_target=/etc/systemd/system/pfc-web.service; ';
  const absent = shell(
    base +
      'systemctl() { printf "LoadState=not-found\\nActiveState=inactive\\nFragmentPath=\\nDropInPaths=\\n"; return 1; }; check_service',
  );
  assert.equal(absent.status, 0, absent.stderr);
  for (const [details, expected] of [
    ['LoadState=loaded\\nActiveState=active\\nFragmentPath=\\nDropInPaths=\\n', /not inactive/],
    [
      'LoadState=loaded\\nActiveState=inactive\\nFragmentPath=/usr/lib/systemd/system/pfc-web.service\\nDropInPaths=\\n',
      /Conflicting/,
    ],
    [
      'LoadState=loaded\\nActiveState=inactive\\nFragmentPath=\\nDropInPaths=/tmp/override.conf\\n',
      /drop-ins/,
    ],
    ['LoadState=masked\\nActiveState=inactive\\nFragmentPath=\\nDropInPaths=\\n', /load state/],
  ]) {
    assertFailure(
      shell(base + 'systemctl() { printf "%b" "$details"; }; details=$1; check_service', details),
      expected,
    );
  }
  assertFailure(shell(base + 'systemctl() { return 1; }; check_service'), /Unable to inspect/);
});

test('bootstrap refuses symlinks and unexpected file types', linux, () => {
  const directory = mkdtempSync(join(tmpdir(), 'pfc-bootstrap-'));
  try {
    const dangling = join(directory, 'dangling');
    symlinkSync(join(directory, 'missing'), dangling);
    assertFailure(shell('check_path "$1" dir 755', dangling), /Symlink refused/);
    const file = join(directory, 'file');
    writeFileSync(file, 'fixture');
    assertFailure(shell('check_path "$1" dir 755', file), /Expected directory/);
    assert.equal(shell('check_path "$1" dir 755', join(directory, 'missing')).status, 0);
  } finally {
    rmSync(directory, { recursive: true });
  }
});

test('bootstrap refuses port drift without leaking private file contents', linux, () => {
  const directory = mkdtempSync(join(tmpdir(), 'pfc-bootstrap-'));
  try {
    const file = join(directory, 'runtime.env');
    const command = 'env_file=$1; port=7100; check_path() { :; }; check_environment_file';
    for (const content of ['PORT=7101', 'PORT=7100\nPORT=7100', 'DATABASE_URL=fixture-secret']) {
      writeFileSync(file, `${content}\nDATABASE_URL=fixture-secret\n`);
      const result = shell(command, file);
      assertFailure(result, /PORT/);
      assert.doesNotMatch(result.stderr + result.stdout, /fixture-secret/);
    }
    writeFileSync(file, 'PORT=7100\nDATABASE_URL=fixture-secret\n');
    const result = shell(command, file);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout + result.stderr, '');
  } finally {
    rmSync(directory, { recursive: true });
  }
});

test('bootstrap reuses only matching dedicated service identities', linux, () => {
  const identity = 'runtime_user=pfc-web; ';
  assert.equal(shell(identity + 'getent() { return 2; }; check_identity').status, 0);
  const mock = `getent() {
    case "$1:\${2-}" in
      group:pfc-web) printf 'pfc-web:x:991:\\n';;
      passwd:pfc-web) printf 'pfc-web:x:991:991::/nonexistent:/usr/sbin/nologin\\n';;
      passwd:) printf 'pfc-web:x:991:991::/nonexistent:/usr/sbin/nologin\\n';;
      *) return 2;;
    esac
  }; `;
  const valid = shell(identity + mock + 'id() { printf 991; }; check_identity');
  assert.equal(valid.status, 0, valid.stderr);
  assertFailure(
    shell(identity + mock + 'id() { printf "991 27"; }; check_identity'),
    /supplementary groups/,
  );
  assertFailure(
    shell(identity + mock.replaceAll('/usr/sbin/nologin', '/bin/bash') + 'check_identity'),
    /does not match/,
  );
});

test(
  'bootstrap refuses existing configuration drift and skips exact installed files',
  linux,
  () => {
    const directory = mkdtempSync(join(tmpdir(), 'pfc-bootstrap-'));
    try {
      const source = join(directory, 'source');
      const target = join(directory, 'target');
      writeFileSync(source, 'trusted unit');
      const command =
        'check_path() { :; }; install() { printf "install %s\\n" "$*"; }; install_copy "$1" "$2"';
      const missing = shell(command, source, target);
      assert.equal(missing.status, 0, missing.stderr);
      assert.match(missing.stdout, /install -o root -g root -m 0644/);
      writeFileSync(target, 'trusted unit');
      const exact = shell(command, source, target);
      assert.equal(exact.status, 0, exact.stderr);
      assert.equal(exact.stdout, '');
      writeFileSync(target, 'drift');
      assertFailure(shell(command, source, target), /Existing configuration differs/);
    } finally {
      rmSync(directory, { recursive: true });
    }
  },
);

test('bootstrap refuses a port allocated to a stopped peer environment', linux, () => {
  const base = mkdtempSync(join(tmpdir(), 'pfc-peer-port-'));
  try {
    const { status, stderr } = shell(
      'parse_args "$@"',
      '--environment=staging',
      '--app=web',
      '--port=7101',
      '--check',
    );
    assert.equal(status, 0, stderr);
    const command =
      'project_base=$1; environment=staging; app=web; port=$2; check_path() { :; }; check_peer_port';
    const setup = shell(
      'mkdir -p "$1/production/shared/config"; printf "PORT=7100\nDATABASE_URL=fixture-secret\n" > "$1/production/shared/config/web.env"',
      base,
    );
    assert.equal(setup.status, 0, setup.stderr);
    assert.equal(shell(command, base, '7101').status, 0);
    const conflict = shell(command, base, '7100');
    assertFailure(conflict, /allocated to the other environment/);
    assert.doesNotMatch(conflict.stderr, /fixture-secret/);
  } finally {
    rmSync(base, { recursive: true });
  }
});
