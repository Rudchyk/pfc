import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { buildInfraArtifact } from './infra-artifact.mjs';
import { deliver, parseDelivery } from './deliver.mjs';

function fixture(t, { alloy = true, referenceOnly = false } = {}) {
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
    'infra/nginx/pfc-staging.conf',
    'infra/nginx/verify-proxy.py',
    'infra/backup/backup.py',
    'infra/systemd/pfc-db-backup.service',
    'infra/systemd/pfc-db-backup.timer',
    'infra/prometheus/scrape/pfc-production.yml',
    'infra/prometheus/scrape/pfc-staging.yml',
    'infra/prometheus/rules/57-pfc-web.yml',
    'infra/prometheus/tests/pfc-web.test.yml',
    'infra/backup-monitoring/collect.py',
    'infra/systemd/pfc-backup-monitoring.service',
    'infra/systemd/pfc-backup-monitoring.timer',
    'infra/prometheus/rules/58-pfc-backup.yml',
    'infra/prometheus/tests/pfc-backup.test.yml',
  ];
  for (const file of files) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), 'committed ' + file + '\n');
  }
  if (alloy || referenceOnly) {
    for (const env of ['staging', 'production']) {
      const path = join(root, 'infra/alloy/pfc-web-' + env + '.alloy');
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, 'synthetic ' + env + ' fragment\n');
    }
  }
  if (alloy) writeFileSync(join(root, 'infra/operator/infra-revision.py'), 'ALLOY_MAPPINGS = []\n');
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
  assert.ok(tar.includes('"scope":"nginx-production"'));
  assert.ok(tar.includes('"scope":"nginx-staging"'));
  assert.ok(tar.includes('"scope":"prometheus-production"'));
  assert.ok(tar.includes('"scope":"prometheus-staging"'));
  assert.ok(tar.includes('"scope":"backup-monitoring"'));
  assert.ok(tar.includes('"target":"/etc/prometheus/scrape.d/pfc-production.yml"'));
  assert.ok(tar.includes('"target":"/etc/prometheus/scrape.d/pfc-staging.yml"'));
  assert.ok(tar.includes('"target":"/etc/nginx/sites-enabled/pfc-production.conf"'));
  assert.ok(tar.includes('"target":"/etc/nginx/sites-enabled/pfc-staging.conf"'));
  for (const env of ['staging', 'production']) {
    assert.ok(tar.includes('"scope":"alloy-' + env + '"'));
    assert.ok(tar.includes('"target":"/etc/alloy/conf.d/pfc-web-' + env + '.alloy","mode":"0640"'));
  }
  assert.ok(!tar.includes('dirty-source-fixture'));
  assert.ok(!tar.includes('untracked-secret-fixture'));
  assert.throws(() => buildInfraArtifact(root, 'HEAD'), /full committed/);
});

test('explicit pre-Nginx revisions retain their original manifest schema', (t) => {
  const { root, git } = fixture(t, { alloy: false });
  git(
    'rm',
    'infra/nginx/pfc-production.conf',
    'infra/nginx/pfc-staging.conf',
    'infra/nginx/verify-proxy.py',
    'infra/backup/backup.py',
    'infra/systemd/pfc-db-backup.service',
    'infra/systemd/pfc-db-backup.timer',
    'infra/prometheus/scrape/pfc-production.yml',
    'infra/prometheus/scrape/pfc-staging.yml',
    'infra/prometheus/rules/57-pfc-web.yml',
    'infra/prometheus/tests/pfc-web.test.yml',
    'infra/backup-monitoring/collect.py',
    'infra/systemd/pfc-backup-monitoring.service',
    'infra/systemd/pfc-backup-monitoring.timer',
    'infra/prometheus/rules/58-pfc-backup.yml',
    'infra/prometheus/tests/pfc-backup.test.yml',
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

test('historical combined Nginx and Prometheus revisions remain buildable', (t) => {
  const { root, git } = fixture(t, { alloy: false });
  git(
    'rm',
    'infra/nginx/pfc-staging.conf',
    'infra/prometheus/scrape/pfc-production.yml',
    'infra/prometheus/scrape/pfc-staging.yml',
  );
  mkdirSync(join(root, 'infra/prometheus/scrape'), { recursive: true });
  writeFileSync(
    join(root, 'infra/prometheus/scrape/pfc.yml'),
    'committed infra/prometheus/scrape/pfc.yml\n',
  );
  git('add', 'infra/prometheus/scrape/pfc.yml');
  git('commit', '-qm', 'combined');
  const revision = git('rev-parse', 'HEAD');
  assert.throws(() => buildInfraArtifact(root), /missing the staging Nginx source/);
  const result = buildInfraArtifact(root, revision);
  t.after(result.cleanup);
  const tar = gunzipSync(readFileSync(join(result.directory, 'infra.tar.gz'))).toString();
  assert.ok(tar.includes('"scope":"nginx"'));
  assert.ok(tar.includes('"scope":"prometheus"'));
  assert.ok(tar.includes('"target":"/etc/prometheus/scrape.d/pfc.yml"'));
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

test('partial Prometheus bundle is refused and explicit older backup revisions remain valid', (t) => {
  const { root, git } = fixture(t, { alloy: false });
  git(
    'rm',
    'infra/backup-monitoring/collect.py',
    'infra/systemd/pfc-backup-monitoring.service',
    'infra/systemd/pfc-backup-monitoring.timer',
    'infra/prometheus/rules/58-pfc-backup.yml',
    'infra/prometheus/tests/pfc-backup.test.yml',
    'infra/prometheus/scrape/pfc-production.yml',
  );
  git('commit', '-qm', 'partial');
  assert.throws(() => buildInfraArtifact(root), /missing split Prometheus sources/);
  assert.throws(
    () => buildInfraArtifact(root, git('rev-parse', 'HEAD')),
    /missing split Prometheus sources/,
  );
  git(
    'rm',
    'infra/prometheus/scrape/pfc-staging.yml',
    'infra/prometheus/rules/57-pfc-web.yml',
    'infra/prometheus/tests/pfc-web.test.yml',
  );
  git('commit', '-qm', 'pre-prometheus');
  const result = buildInfraArtifact(root, git('rev-parse', 'HEAD'));
  t.after(result.cleanup);
  const tar = gunzipSync(readFileSync(join(result.directory, 'infra.tar.gz'))).toString();
  assert.ok(tar.includes('"scope":"backup"'));
  assert.ok(!tar.includes('"scope":"prometheus"'));
});

test('old Prometheus archives remain valid; incomplete monitoring scope is refused', (t) => {
  const { root, git } = fixture(t, { alloy: false });
  git('rm', 'infra/backup-monitoring/collect.py');
  git('commit', '-qm', 'partial monitoring');
  assert.throws(() => buildInfraArtifact(root), /missing backup monitoring sources/);
  git(
    'rm',
    'infra/systemd/pfc-backup-monitoring.service',
    'infra/systemd/pfc-backup-monitoring.timer',
    'infra/prometheus/rules/58-pfc-backup.yml',
    'infra/prometheus/tests/pfc-backup.test.yml',
  );
  git('commit', '-qm', 'pre-monitoring');
  const result = buildInfraArtifact(root, git('rev-parse', 'HEAD'));
  t.after(result.cleanup);
  const tar = gunzipSync(readFileSync(join(result.directory, 'infra.tar.gz'))).toString();
  assert.ok(tar.includes('"scope":"prometheus-production"'));
  assert.ok(tar.includes('"scope":"prometheus-staging"'));
  assert.ok(!tar.includes('"scope":"backup-monitoring"'));
});

test('historical #124 references without delivery contract preserve old manifest', (t) => {
  const { root, revision } = fixture(t, { alloy: false, referenceOnly: true });
  assert.throws(() => buildInfraArtifact(root), /complete Alloy delivery contract/);
  const result = buildInfraArtifact(root, revision);
  t.after(result.cleanup);
  const tar = gunzipSync(readFileSync(join(result.directory, 'infra.tar.gz'))).toString();
  assert.ok(tar.includes('"scope":"prometheus-staging"'));
  assert.ok(!tar.includes('"scope":"alloy-staging"'));
  assert.ok(!tar.includes('infra/alloy/pfc-web-production.alloy'));
});

test('new Alloy manifests refuse incomplete or nonregular fragment pairs', (t) => {
  const { root, git } = fixture(t);
  git('rm', 'infra/alloy/pfc-web-production.alloy');
  git('commit', '-qm', 'partial Alloy');
  assert.throws(() => buildInfraArtifact(root), /complete Alloy delivery contract/);
  assert.throws(
    () => buildInfraArtifact(root, git('rev-parse', 'HEAD')),
    /complete Alloy delivery contract/,
  );
  mkdirSync(join(root, 'infra/alloy/pfc-web-production.alloy'));
  writeFileSync(join(root, 'infra/alloy/pfc-web-production.alloy/child'), 'not a fragment');
  git('add', 'infra/alloy/pfc-web-production.alloy');
  git('commit', '-qm', 'nonregular Alloy');
  assert.throws(() => buildInfraArtifact(root), /regular file/);
});
