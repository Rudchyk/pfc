import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const drop = fileURLToPath(new URL('../infra/database/drop.sh', import.meta.url));
const skip = process.platform !== 'linux' || process.getuid?.() === 0;

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'pfc-drop-cli-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  writeFileSync(join(directory, 'hostname'), '#!/bin/sh\nprintf "%s\\n" "$MOCK_HOST"\n', {
    mode: 0o700,
  });
  writeFileSync(
    join(directory, 'sudo'),
    `#!/bin/sh
printf '%s\\n' "$@" >> "$MOCK_LOG"
cat >> "$MOCK_LOG"
case " $* " in
  *" --dbname=pfc_staging "*)
    [ "$MOCK_FAIL" = pristine ] && exit 3
    printf '%s\\n' "$MOCK_IDENTITY"
    ;;
  *" --dbname=postgres "*)
    [ "$MOCK_FAIL" = maintenance ] && exit 3
    ;;
  *) exit 99 ;;
esac
exit 0
`,
    { mode: 0o700 },
  );
  const log = join(directory, 'calls');
  return (args, { host = 'shared', fail = '', identity = '12345|100.000000' } = {}) => {
    writeFileSync(log, '');
    const result = spawnSync('bash', [drop, ...args], {
      encoding: 'utf8',
      env: {
        PATH: directory + ':/usr/bin:/bin',
        MOCK_HOST: host,
        MOCK_FAIL: fail,
        MOCK_IDENTITY: identity,
        MOCK_LOG: log,
      },
    });
    return { ...result, calls: readFileSync(log, 'utf8') };
  };
}

test(
  'staging drop rejects protected targets, missing confirmation and wrong host before sudo',
  { skip },
  (t) => {
    const run = fixture(t);
    for (const args of [
      [],
      ['--db=pfc_staging'],
      ['--db=pfc_staging', '--confirm=wrong'],
      ['--db=pfc_prod', '--confirm=pfc_prod'],
      ['--db=pfc_prod', '--check'],
      ['--db=pfc_staging', '--check', '--confirm=pfc_staging'],
      ['--db=pfc_staging', '--check', '--db=pfc_staging'],
      ['--db=pfc_staging', '--check', '--port=65536'],
    ]) {
      const result = run(args);
      assert.notEqual(result.status, 0);
      assert.equal(result.calls, '');
    }
    assert.equal(run(['--db=pfc_staging', '--check'], { host: 'other' }).calls, '');
  },
);

test('drop check and apply pass resolved identity and exact mode to maintenance', { skip }, (t) => {
  const run = fixture(t);
  const check = run(['--db=pfc_staging', '--check']);
  assert.equal(check.status, 0);
  assert.match(check.calls, /--dbname=pfc_staging/);
  assert.match(check.calls, /--dbname=postgres/);
  assert.match(check.calls, /--set=oid=12345/);
  assert.match(check.calls, /--set=started=100\.000000/);
  assert.match(check.calls, /--set=apply=false/);
  const apply = run(['--db=pfc_staging', '--confirm=pfc_staging', '--port=5433']);
  assert.equal(apply.status, 0);
  assert.match(apply.calls, /--set=apply=true/);
  assert.match(apply.calls, /--port=5433/);
  assert.match(apply.calls, /pg_try_advisory_lock\(741319, 66\)/);
  assert.doesNotMatch(apply.calls, /DROP DATABASE.*FORCE|DROP OWNED|CASCADE/);
});

test(
  'failed pristine check or invalid identity stops before maintenance; maintenance failure propagates',
  { skip },
  (t) => {
    const run = fixture(t);
    const args = ['--db=pfc_staging', '--confirm=pfc_staging'];
    for (const options of [{ fail: 'pristine' }, { identity: 'invalid' }]) {
      const result = run(args, options);
      assert.notEqual(result.status, 0);
      assert.doesNotMatch(result.calls, /--dbname=postgres/);
    }
    assert.equal(run(args, { fail: 'maintenance' }).status, 3);
  },
);

test('drop uses the same complete pristine catalog predicate as the DB runner', () => {
  const script = readFileSync(drop, 'utf8');
  const source = readFileSync(
    new URL('../packages/db/src/initial-migration.ts', import.meta.url),
    'utf8',
  );
  const predicate = source.match(/`(SELECT NOT \([\s\S]*?\) AS pristine)`/);
  assert.ok(predicate);
  assert.ok(script.includes(predicate[1]));
});
