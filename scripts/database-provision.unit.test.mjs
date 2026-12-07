import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const provision = fileURLToPath(new URL('../infra/database/provision.sh', import.meta.url));

// Unix-only smoke checks with mock hostname and sudo. No psql or real database access.
const skip = process.platform !== 'linux' || process.getuid?.() === 0;

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'pfc-provision-cli-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  writeFileSync(join(directory, 'hostname'), '#!/bin/sh\nprintf "%s\\n" "$MOCK_HOST"\n', {
    mode: 0o700,
  });
  writeFileSync(
    join(directory, 'sudo'),
    '#!/bin/sh\nprintf "MOCK_SUDO\\n"; printf "%s\\n" "$@"; cat >/dev/null\n',
    { mode: 0o700 },
  );
  return (args, host = 'shared') =>
    spawnSync('bash', [provision, ...args], {
      encoding: 'utf8',
      env: { PATH: directory + ':/usr/bin:/bin', MOCK_HOST: host },
    });
}

test(
  'server provisioning defaults to approved host, port and create; explicit db selects roles',
  { skip },
  (t) => {
    const run = fixture(t);
    const result = run(['--db=pfc_staging']);
    assert.equal(result.status, 0);
    assert.match(
      result.stdout,
      /Host=shared environment=staging db=pfc_staging port=5432 mode=--apply/,
    );
    assert.match(result.stdout, /--set=apply=true/);
    assert.match(result.stdout, /--set=migrate=pfc_staging_migrate/);
    assert.match(result.stdout, /--set=runtime=pfc_staging_runtime/);
    const check = run(['--db=pfc_prod', '--host=other', '--port=5433', '--check'], 'other');
    assert.equal(check.status, 0);
    assert.match(
      check.stdout,
      /Host=other environment=production db=pfc_prod port=5433 mode=--check/,
    );
    assert.match(check.stdout, /--set=apply=false/);
    assert.match(check.stdout, /--host=\/var\/run\/postgresql/);
  },
);

test(
  'server provisioning fails closed before sudo for bad targets, duplicate options and old flags',
  { skip },
  (t) => {
    const run = fixture(t);
    for (const args of [
      [],
      ['--db='],
      ['--db=other'],
      ['--db=pfc_staging', '--db=pfc_prod'],
      ['--db=pfc_staging', '--port=0'],
      ['--db=pfc_staging', '--port=65536'],
      ['--db=pfc_staging', '--port=5432', '--port=5432'],
      ['--db=pfc_staging', '--host='],
      ['--db=pfc_staging', '--host=other'],
      ['--db=pfc_staging', '--check', '--check'],
      ['--db=pfc_staging', '--environment=staging'],
      ['--db=pfc_staging', '--confirm=create-pfc_staging'],
    ]) {
      const result = run(args);
      assert.notEqual(result.status, 0, args.join(' '));
      assert.doesNotMatch(result.stdout, /MOCK_SUDO/);
    }
    const wrongHost = run(['--db=pfc_staging'], 'unapproved');
    assert.notEqual(wrongHost.status, 0);
    assert.doesNotMatch(wrongHost.stdout, /MOCK_SUDO/);
  },
);
