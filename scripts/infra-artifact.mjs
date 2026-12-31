import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const infraArtifact = { name: 'infra', artifactName: 'infra.tar.gz' };
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

// Explicit source/target contract. New infrastructure components extend both
// this publisher and the independently trusted server allowlist.
const legacyMappings = [
  ['.nvmrc', 'bootstrap', null, '0644'],
  ['infra/bootstrap.sh', 'bootstrap', null, '0644'],
  ['infra/operator/install.sh', 'bootstrap', null, '0644'],
  ['infra/operator/infra-revision.py', 'bootstrap', null, '0644'],
  ['infra/operator/commands.py', 'operator', '/usr/local/libexec/pfc/commands.py', '0755'],
  ['infra/deploy/release.py', 'operator', '/usr/local/libexec/pfc/release.py', '0644'],
  ['infra/database/provision.sh', 'operator', '/usr/local/libexec/pfc/provision.sh', '0644'],
  ['infra/database/drop.sh', 'operator', '/usr/local/libexec/pfc/drop.sh', '0644'],
  ...['staging', 'production'].flatMap((env) => [
    [
      'infra/systemd/pfc-web-' + env + '.service',
      env,
      '/etc/systemd/system/pfc-web-' + env + '.service',
      '0644',
    ],
    [
      'infra/systemd/web-preflight.mjs',
      env,
      '/usr/local/libexec/pfc/' + env + '/web-preflight.mjs',
      '0644',
    ],
  ]),
];

const nginxMappings = [
  [
    'infra/nginx/pfc-production.conf',
    'nginx',
    '/etc/nginx/sites-enabled/pfc-production.conf',
    '0644',
  ],
  ['infra/nginx/verify-proxy.py', 'bootstrap', null, '0644'],
];

const nginxSplitMappings = [
  [
    'infra/nginx/pfc-production.conf',
    'nginx-production',
    '/etc/nginx/sites-enabled/pfc-production.conf',
    '0644',
  ],
  [
    'infra/nginx/pfc-staging.conf',
    'nginx-staging',
    '/etc/nginx/sites-enabled/pfc-staging.conf',
    '0644',
  ],
  ['infra/nginx/verify-proxy.py', 'bootstrap', null, '0644'],
];

const backupMappings = [
  ['infra/backup/backup.py', 'backup', '/usr/local/sbin/pfc-db-backup', '0755'],
  ['infra/backup/backup.py', 'backup', '/usr/local/sbin/pfc-db-restore', '0755'],
  [
    'infra/systemd/pfc-db-backup.service',
    'backup',
    '/etc/systemd/system/pfc-db-backup.service',
    '0644',
  ],
  [
    'infra/systemd/pfc-db-backup.timer',
    'backup',
    '/etc/systemd/system/pfc-db-backup.timer',
    '0644',
  ],
];

const prometheusMappings = [
  ['infra/prometheus/scrape/pfc.yml', 'prometheus', '/etc/prometheus/scrape.d/pfc.yml', '0644'],
  [
    'infra/prometheus/rules/57-pfc-web.yml',
    'prometheus',
    '/etc/prometheus/rules/57-pfc-web.yml',
    '0644',
  ],
  ['infra/prometheus/tests/pfc-web.test.yml', 'bootstrap', null, '0644'],
];

const prometheusSplitMappings = [
  [
    'infra/prometheus/scrape/pfc-production.yml',
    'prometheus-production',
    '/etc/prometheus/scrape.d/pfc-production.yml',
    '0644',
  ],
  [
    'infra/prometheus/rules/57-pfc-web.yml',
    'prometheus-production',
    '/etc/prometheus/rules/57-pfc-web.yml',
    '0644',
  ],
  [
    'infra/prometheus/scrape/pfc-staging.yml',
    'prometheus-staging',
    '/etc/prometheus/scrape.d/pfc-staging.yml',
    '0644',
  ],
  ['infra/prometheus/tests/pfc-web.test.yml', 'bootstrap', null, '0644'],
];

const backupMonitoringMappings = [
  [
    'infra/backup-monitoring/collect.py',
    'backup-monitoring',
    '/usr/local/libexec/pfc/backup-monitoring.py',
    '0644',
  ],
  ...['pfc-backup-monitoring.service', 'pfc-backup-monitoring.timer'].map((unit) => [
    'infra/systemd/' + unit,
    'backup-monitoring',
    '/etc/systemd/system/' + unit,
    '0644',
  ]),
  [
    'infra/prometheus/rules/58-pfc-backup.yml',
    'backup-monitoring',
    '/etc/prometheus/rules/58-pfc-backup.yml',
    '0644',
  ],
  ['infra/prometheus/tests/pfc-backup.test.yml', 'bootstrap', null, '0644'],
];

// #126 is the first revision that publishes the reference files. Older
// commits may contain both reference fragments but their original manifest
// excluded them. Preserve the historical shape for explicit old revisions.
const alloyMappings = ['staging', 'production'].map((env) => [
  'infra/alloy/pfc-web-' + env + '.alloy',
  'alloy-' + env,
  '/etc/alloy/conf.d/pfc-web-' + env + '.alloy',
  '0640',
]);

function git(root, args) {
  const result = spawnSync('git', args, {
    cwd: root,
    shell: false,
    maxBuffer: 8 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (result.error || result.status !== 0) throw new Error('Infra Git artifact command failed.');
  return result.stdout;
}

export function buildInfraArtifact(root, requested) {
  if (requested !== undefined && !/^[a-f0-9]{40}$/.test(requested))
    throw new Error('Specify a full committed infra revision.');
  const revision = git(root, ['rev-parse', '--verify', (requested ?? 'HEAD') + '^{commit}'])
    .toString()
    .trim();
  if (!/^[a-f0-9]{40}$/.test(revision) || (requested && revision !== requested))
    throw new Error('Invalid infra revision.');
  const time = git(root, ['show', '-s', '--format=%ct', revision]).toString().trim();
  if (!/^\d+$/.test(time)) throw new Error('Invalid infra revision timestamp.');
  const release =
    new Date(Number(time) * 1000).toISOString().replace(/[:.]/g, '-') + '_' + revision.slice(0, 12);
  const hasNginx = git(root, ['ls-tree', revision, '--', nginxMappings[0][0]]).length > 0;
  if (!hasNginx && requested === undefined)
    throw new Error('Current infra revision is missing the Nginx source.');
  const hasSplitNginx = git(root, ['ls-tree', revision, '--', nginxSplitMappings[1][0]]).length > 0;
  if (!hasSplitNginx && requested === undefined)
    throw new Error('Current infra revision is missing the staging Nginx source.');
  const hasBackup = git(root, ['ls-tree', revision, '--', backupMappings[0][0]]).length > 0;
  if (!hasBackup && requested === undefined)
    throw new Error('Current infra revision is missing backup source.');
  const splitPrometheusSources = prometheusSplitMappings.filter(
    ([source]) => git(root, ['ls-tree', revision, '--', source]).length > 0,
  );
  const legacyPrometheusSources = prometheusMappings.filter(
    ([source]) => git(root, ['ls-tree', revision, '--', source]).length > 0,
  );
  const hasSplitPrometheus =
    git(root, ['ls-tree', revision, '--', prometheusSplitMappings[0][0]]).length > 0 ||
    git(root, ['ls-tree', revision, '--', prometheusSplitMappings[2][0]]).length > 0;
  if (hasSplitPrometheus) {
    if (splitPrometheusSources.length !== prometheusSplitMappings.length)
      throw new Error('Infra revision is missing split Prometheus sources.');
  } else if (
    requested === undefined ||
    (legacyPrometheusSources.length > 0 &&
      legacyPrometheusSources.length !== prometheusMappings.length)
  ) {
    throw new Error('Infra revision is missing Prometheus sources.');
  }
  const prometheusSources = hasSplitPrometheus ? splitPrometheusSources : legacyPrometheusSources;
  const backupMonitoringSources = backupMonitoringMappings.filter(
    ([source]) => git(root, ['ls-tree', revision, '--', source]).length > 0,
  );
  if (
    backupMonitoringSources.length !== backupMonitoringMappings.length &&
    (requested === undefined || backupMonitoringSources.length > 0)
  )
    throw new Error('Infra revision is missing backup monitoring sources.');
  const alloySources = alloyMappings.filter(
    ([source]) => git(root, ['ls-tree', revision, '--', source]).length > 0,
  );
  const hasAlloyContract = git(root, ['show', revision + ':infra/operator/infra-revision.py'])
    .toString()
    .includes('ALLOY_MAPPINGS =');
  if (
    (alloySources.length > 0 && alloySources.length !== alloyMappings.length) ||
    ((hasAlloyContract || requested === undefined) &&
      alloySources.length !== alloyMappings.length) ||
    (requested === undefined && !hasAlloyContract) ||
    (hasAlloyContract &&
      (!hasSplitNginx ||
        !hasSplitPrometheus ||
        !hasBackup ||
        backupMonitoringSources.length !== backupMonitoringMappings.length))
  )
    throw new Error('Infra revision is missing the complete Alloy delivery contract.');
  const mappings = [
    ...legacyMappings,
    ...(hasSplitNginx ? nginxSplitMappings : hasNginx ? nginxMappings : []),
    ...(hasBackup ? backupMappings : []),
    ...prometheusSources,
    ...backupMonitoringSources,
    ...(hasAlloyContract ? alloyMappings : []),
  ];
  const sources = [...new Set(mappings.map(([source]) => source))];
  const files = new Map();
  for (const source of sources) {
    const entry = git(root, ['ls-tree', revision, '--', source]).toString();
    if (!/^100(644|755) blob [a-f0-9]{40}\t/.test(entry))
      throw new Error('Infra source must be a committed regular file: ' + source);
    const bytes = git(root, ['show', revision + ':' + source]);
    if (!bytes.length || bytes.length > 1024 * 1024) throw new Error('Invalid infra source size.');
    files.set(source, digest(bytes));
  }
  const manifest = {
    kind: 'infra',
    revision,
    release,
    files: mappings.map(([source, scope, target, mode]) => ({
      source,
      scope,
      target,
      mode,
      sha256: files.get(source),
    })),
  };
  const directory = mkdtempSync(join(tmpdir(), 'pfc-infra-'));
  const archive = join(directory, infraArtifact.artifactName);
  try {
    git(root, [
      'archive',
      '--format=tar.gz',
      '--add-virtual-file=infra-manifest.json:' + JSON.stringify(manifest),
      '--output=' + archive,
      revision,
      '--',
      ...sources,
    ]);
    return {
      directory,
      revision,
      release,
      digest: digest(readFileSync(archive)),
      cleanup: () => rmSync(directory, { recursive: true, force: true }),
    };
  } catch (error) {
    rmSync(directory, { recursive: true, force: true });
    throw error;
  }
}
