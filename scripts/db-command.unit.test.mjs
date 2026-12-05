import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { databaseInvocation, runDatabaseCommand } from './db-command.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'db-env-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(
    join(root, '.env.local'),
    'DATABASE_URL=synthetic-dev\nDATABASE_BACKUP_DIR=dev-storage\n',
  );
  writeFileSync(join(root, '.env.qa.local'), 'DATABASE_URL=synthetic-qa\n');
  writeFileSync(join(root, 'custom stage.env'), 'DATABASE_URL=synthetic-stage\n');
  writeFileSync(join(root, 'empty.env'), 'UNRELATED=1\n');
  mkdirSync(join(root, 'packages/db/scripts'), { recursive: true });
  // No real DB code: record selected values and forwarded arguments in a synthetic child.
  writeFileSync(
    join(root, 'packages/db/scripts/db.ts'),
    'console.log(JSON.stringify({url:process.env.DATABASE_URL,backup:process.env.DATABASE_BACKUP_DIR,args:process.argv.slice(2)}))',
  );
  return root;
}

test('one config file is selected for working, QA and staging targets', (t) => {
  const root = fixture(t);
  for (const [args, name] of [
    [['db', 'status', '--db=pfc'], '.env.local'],
    [['db', 'create', '--db=pfc_staging'], '.env.local'],
    [['db', 'create', '--db=pfc_staging_test'], '.env.qa.local'],
    [['db', 'create', '--db=pfc_staging', '--env=custom stage.env'], 'custom stage.env'],
    [['db', 'create', '--db=pfc_test'], '.env.qa.local'],
    [['db', 'status', '--db', 'pfc_test_17'], '.env.qa.local'],
    [['integration', '--db=pfc_test'], '.env.qa.local'],
    [['db', 'clone', '--branch=feat/17-linux-build'], '.env.local'],
    [['seed', 'plan', '--db=pfc_staging', '--env=custom stage.env'], 'custom stage.env'],
    [['content', 'apply', '--db=pfc_staging', '--env', 'custom stage.env'], 'custom stage.env'],
    [['integration', '--db=pfc_staging_test', '--env=custom stage.env'], 'custom stage.env'],
  ]) {
    assert.equal(databaseInvocation(root, args).path, join(root, name));
  }
  for (const target of ['pfc_staging', 'pfc_staging_test']) {
    const name = target === 'pfc_staging_test' ? '.env.qa.local' : '.env.local';
    for (const command of ['create', 'status', 'migrate', 'drop', 'backup', 'restore']) {
      assert.equal(
        databaseInvocation(root, ['db', command, '--db=' + target]).path,
        join(root, name),
      );
    }
    for (const entry of ['seed', 'content']) {
      assert.equal(
        databaseInvocation(root, [entry, 'plan', '--db=' + target]).path,
        join(root, name),
      );
    }
  }
  assert.equal(
    databaseInvocation(root, ['integration', '--db=pfc_staging_test']).path,
    join(root, '.env.qa.local'),
  );
  assert.deepEqual(
    databaseInvocation(root, ['db', 'status', '--db=pfc_staging', '--env', 'custom stage.env'])
      .forwarded,
    ['status', '--db=pfc_staging'],
  );
});

test('invalid, missing and repeated file selection fails before spawning', (t) => {
  const root = fixture(t);
  for (const args of [
    ['db', 'create', '--db=pfc_staging', '--env=missing'],
    ['db', 'status', '--db=pfc', '--env=missing'],
    ['db', 'status', '--db=pfc', '--env=packages'],
    ['db', 'status', '--db=pfc', '--env='],
    ['db', 'status', '--db=pfc', '--env=.env.local', '--env=.env.qa.local'],
    ['db', 'status', '--db=pfc', '--db=pfc_test'],
    ['db', 'status', '--db=pfc', '--env'],
  ]) {
    assert.throws(() => runDatabaseCommand(root, args, () => assert.fail('must not spawn')));
  }
});

test('dotenv loads only the chosen file, without inherited URL or backup storage fallback', (t) => {
  const root = fixture(t);
  const inherited = {
    ...process.env,
    DATABASE_URL: 'synthetic-inherited',
    DATABASE_BACKUP_DIR: 'inherited-storage',
  };
  for (const [args, expected] of [
    [
      ['db', 'create', '--db=pfc_staging'],
      { url: 'synthetic-dev', backup: 'dev-storage', args: ['create', '--db=pfc_staging'] },
    ],
    [
      ['db', 'create', '--db=pfc_staging_test'],
      { url: 'synthetic-qa', args: ['create', '--db=pfc_staging_test'] },
    ],
    [
      ['db', 'create', '--db=pfc_staging', '--env=custom stage.env'],
      { url: 'synthetic-stage', args: ['create', '--db=pfc_staging'] },
    ],
    [
      ['db', 'status', '--db=pfc'],
      { url: 'synthetic-dev', backup: 'dev-storage', args: ['status', '--db=pfc'] },
    ],
    [['db', 'status', '--db=pfc_test'], { url: 'synthetic-qa', args: ['status', '--db=pfc_test'] }],
    [
      ['db', 'migrate', '--db=pfc_staging', '--confirm=pfc_staging'],
      {
        url: 'synthetic-dev',
        backup: 'dev-storage',
        args: ['migrate', '--db=pfc_staging', '--confirm=pfc_staging'],
      },
    ],
    [
      ['db', 'migrate', '--db=pfc_staging_test', '--confirm=pfc_staging_test'],
      {
        url: 'synthetic-qa',
        args: ['migrate', '--db=pfc_staging_test', '--confirm=pfc_staging_test'],
      },
    ],
    [
      ['db', 'status', '--db=pfc_staging', '--env=custom stage.env'],
      { url: 'synthetic-stage', args: ['status', '--db=pfc_staging'] },
    ],
    [
      ['db', 'status', '--db=pfc_staging', '--env=empty.env'],
      { args: ['status', '--db=pfc_staging'] },
    ],
  ]) {
    const result = runDatabaseCommand(
      root,
      args,
      (command, argv, options) => {
        const child = spawnSync(command, argv, { ...options, encoding: 'utf8', stdio: 'pipe' });
        assert.equal(child.status, 0, child.stderr);
        assert.deepEqual(JSON.parse(child.stdout), expected);
        return child;
      },
      inherited,
    );
    assert.equal(result, 0);
  }
});
