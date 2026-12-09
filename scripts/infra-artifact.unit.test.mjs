import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { buildInfraArtifact } from './infra-artifact.mjs';
import { deliver, parseDelivery } from './deliver.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'pfc-infra-git-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  git('init', '-q');
  git('config', 'user.name', 'PFC Test');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'core.autocrlf', 'false');
  git('config', 'commit.gpgsign', 'false');
  const files = [
    '.nvmrc',
    'infra/bootstrap.sh',
    'infra/operator/install.sh',
    'infra/operator/infra-revision.py',
    'infra/operator/commands.py',
    'infra/deploy/release.py',
    'infra/database/provision.sh',
    'infra/database/drop.sh',
    'infra/systemd/pfc-web-staging.service',
    'infra/systemd/pfc-web-production.service',
    'infra/systemd/web-preflight.mjs',
    'infra/nginx/pfc-production.conf',
    'infra/nginx/verify-proxy.py',
    'infra/backup/backup.py',
    'infra/systemd/pfc-db-backup.service',
    'infra/systemd/pfc-db-backup.timer',
  ];
  for (const file of files) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), 'committed ' + file + '\n');
  }
  git('add', '.');
  git('commit', '-qm', 'fixture');
  const revision = git('rev-parse', 'HEAD');
  writeFileSync(join(root, 'delivery.config.json'), JSON.stringify({ host: 'shared' }));
  writeFileSync(join(root, '.env.local'), 'untracked-secret-fixture');
  writeFileSync(join(root, 'infra/bootstrap.sh'), 'dirty-source-fixture');
  return { root, revision, git };
}

test('infra package is deterministic and reads only explicit committed sources', (t) => {
  const { root, revision } = fixture(t);
  const first = buildInfraArtifact(root);
  const second = buildInfraArtifact(root, revision);
  t.after(first.cleanup);
  t.after(second.cleanup);
  assert.equal(first.revision, revision);
  assert.equal(first.digest, second.digest);
  const tar = gunzipSync(readFileSync(join(first.directory, 'infra.tar.gz'))).toString();
  assert.ok(tar.includes('infra-manifest.json'));
  assert.ok(tar.includes('"revision":"' + revision + '"'));
  assert.ok(tar.includes('"target":"/etc/systemd/system/pfc-web-staging.service"'));
  assert.ok(tar.includes('committed infra/bootstrap.sh'));
  assert.ok(tar.includes('"scope":"nginx"'));
  assert.ok(tar.includes('"target":"/etc/nginx/sites-enabled/pfc-production.conf"'));
  assert.ok(!tar.includes('dirty-source-fixture'));
  assert.ok(!tar.includes('untracked-secret-fixture'));
  assert.throws(() => buildInfraArtifact(root, 'HEAD'), /full committed/);
});

test('explicit pre-Nginx revisions retain their original manifest schema', (t) => {
  const { root, git } = fixture(t);
  git(
    'rm',
    'infra/nginx/pfc-production.conf',
    'infra/nginx/verify-proxy.py',
    'infra/backup/backup.py',
    'infra/systemd/pfc-db-backup.service',
    'infra/systemd/pfc-db-backup.timer',
  );
  git('commit', '-qm', 'legacy');
  const revision = git('rev-parse', 'HEAD');
  assert.throws(() => buildInfraArtifact(root), /missing the Nginx source/);
  const result = buildInfraArtifact(root, revision);
  t.after(result.cleanup);
  const tar = gunzipSync(readFileSync(join(result.directory, 'infra.tar.gz'))).toString();
  assert.ok(!tar.includes('"scope":"nginx"'));
  assert.ok(tar.includes('"scope":"production"'));
});

test('infra delivery shares SSH transport, pins Git SHA and refuses wrong options', async (t) => {
  const { root, revision } = fixture(t);
  const calls = [];
  const result = await deliver(root, ['--revision=' + revision], {
    infra: true,
    run(command, args, options) {
      calls.push([command, args]);
      if (command === 'scp') {
        assert.ok(readFileSync(join(options.cwd, 'infra.tar.gz')).length > 0);
      }
      return '/home/operator/pfc-delivery.Abc123\n';
    },
  });
  assert.equal(result.kind, 'infra');
  assert.equal(result.revision, revision);
  assert.match(result.sha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(
    calls.map(([command]) => command),
    ['ssh', 'scp', 'ssh'],
  );
  assert.ok(calls[2][1].at(-1).includes('"kind":"infra"'));
  assert.ok(
    calls[2][1]
      .at(-1)
      .includes("chmod 600 -- '/home/operator/pfc-delivery.Abc123/infra.tar.gz' && printf"),
  );
  for (const args of [['--app=web'], ['--release=latest'], ['--revision=HEAD']])
    assert.throws(() => parseDelivery(args, false, { host: 'shared' }, true));
  await assert.rejects(
    deliver(root, ['--revision=' + 'b'.repeat(40)], {
      infra: true,
      run() {
        assert.fail('SSH called');
      },
    }),
    /Git artifact/,
  );
});
