import { readFileSync, realpathSync, statSync } from 'node:fs';
import { hostname } from 'node:os';
import { isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { createMigrationBackup } from '../src/migration-backup.ts';
import { migrate, migrationStatus } from '../src/migrations.ts';
import { withVerifiedDatabase } from '../src/operations.ts';
import { inspectRuntimePrivileges, requirePlan, serverPlan } from '../src/server-migration.ts';
import {
  readMigrationCredentials,
  resolveServerTarget,
  serverDatabase,
} from '../src/server-target.ts';
import { DatabaseOperationError } from '../src/target.ts';

const artifactRoot = fileURLToPath(new URL('../../../', import.meta.url));

export function parseServerOptions(args: string[]) {
  const { values, positionals, tokens } = parseArgs({
    args,
    options: {
      host: { type: 'string' },
      environment: { type: 'string' },
      db: { type: 'string' },
      port: { type: 'string' },
      release: { type: 'string' },
      revision: { type: 'string' },
      config: { type: 'string' },
      'backup-dir': { type: 'string' },
      confirm: { type: 'string' },
    },
    allowPositionals: true,
    strict: true,
    tokens: true,
  });
  const seen = new Set<string>();
  for (const token of tokens) {
    if (token.kind !== 'option') continue;
    if (seen.has(token.name)) throw new DatabaseOperationError('Repeated server database option.');
    seen.add(token.name);
  }
  const [command] = positionals;
  const { host, environment, db, port, release, revision, config, confirm } = values;
  const backupDirectory = values['backup-dir'];
  if (
    positionals.length !== 1 ||
    !['plan', 'backup', 'migrate', 'runtime-check'].includes(command) ||
    !host ||
    !/^[a-zA-Z0-9][a-zA-Z0-9.-]*$/.test(host) ||
    !environment ||
    !db ||
    !port ||
    !/^\d{1,5}$/.test(port) ||
    Number(port) < 1 ||
    Number(port) > 65535 ||
    !release ||
    !revision ||
    !/^[a-f0-9]{40}$/.test(revision) ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z_[a-f0-9]{12}$/.test(release) ||
    !release.endsWith('_' + revision.slice(0, 12)) ||
    !config ||
    !backupDirectory ||
    !isAbsolute(config) ||
    !isAbsolute(backupDirectory)
  )
    throw new DatabaseOperationError(
      'Specify command, host, environment, database, port, release, revision, private config and backup directory.',
    );
  if (serverDatabase(environment).name !== db)
    throw new DatabaseOperationError('Database does not match the explicit environment.');
  const mutating = command === 'backup' || command === 'migrate';
  if (mutating ? !confirm || !/^[a-f0-9]{64}$/.test(confirm) : confirm !== undefined)
    throw new DatabaseOperationError(
      'Explicit plan confirmation is required for backup/migrate only.',
    );
  return {
    command,
    host,
    environment,
    db,
    port: Number(port),
    release,
    revision,
    config,
    backupDirectory,
    confirm,
  };
}

export function verifyArtifact(release: string, revision: string, contents: string) {
  const identity: unknown = JSON.parse(contents);
  if (
    !identity ||
    typeof identity !== 'object' ||
    JSON.stringify(identity) !== JSON.stringify({ kind: 'db-migrations', release, revision })
  )
    throw new DatabaseOperationError('Migration artifact identity mismatch.');
}

async function main() {
  const options = parseServerOptions(process.argv.slice(2));
  if (
    process.platform !== 'linux' ||
    process.arch !== 'x64' ||
    process.version !== 'v24.20.0' ||
    process.getuid?.() === 0 ||
    hostname() !== options.host
  )
    throw new DatabaseOperationError(
      'Use the pinned Linux/amd64 Node runtime on the explicitly selected host as an unprivileged operator.',
    );
  verifyArtifact(
    options.release,
    options.revision,
    readFileSync(new URL('../migration-release.json', import.meta.url), 'utf8'),
  );
  const backupDirectory = realpathSync(options.backupDirectory);
  const backupInfo = statSync(backupDirectory);
  const fromArtifact = relative(realpathSync(artifactRoot), backupDirectory);
  if (
    backupDirectory !== resolve(options.backupDirectory) ||
    !backupInfo.isDirectory() ||
    backupInfo.uid !== process.getuid?.() ||
    (backupInfo.mode & 0o777) !== 0o700 ||
    (!fromArtifact.startsWith('..' + '/') && fromArtifact !== '..' && !isAbsolute(fromArtifact))
  )
    throw new DatabaseOperationError(
      'Backup directory must be a private operator-owned 0700 directory outside the artifact.',
    );

  // Refuse inherited libpq overrides before loading authoritative credentials.
  for (const key of Object.keys(process.env)) {
    if (
      key.toUpperCase().startsWith('PG') ||
      key === 'DATABASE_URL' ||
      key === 'DATABASE_BACKUP_DIR'
    )
      delete process.env[key];
  }
  const target = resolveServerTarget(
    options.environment,
    options.db,
    options.port,
    readMigrationCredentials(options.config),
  );
  const context = {
    host: options.host,
    environment: options.environment,
    revision: options.revision,
    release: options.release,
    backupDirectory,
  };
  await withVerifiedDatabase(target, async (database) => {
    const readPlan = () => serverPlan(database, target, context);
    const verifyPlan = async () => requirePlan((await readPlan()).confirmation, options.confirm);
    if (options.command === 'plan') {
      console.log(JSON.stringify(await readPlan(), null, 2));
    } else if (options.command === 'backup') {
      const archive = await createMigrationBackup(
        database,
        target,
        () => migrationStatus(database),
        backupDirectory,
        verifyPlan,
      );
      console.log(JSON.stringify({ archive, database: target.name }));
    } else if (options.command === 'migrate') {
      const applied = await migrate(database, target, backupDirectory, verifyPlan);
      console.log(
        JSON.stringify({ applied, database: target.name, status: await migrationStatus(database) }),
      );
    } else {
      const plan = await readPlan();
      if (plan.status.pending.length)
        throw new DatabaseOperationError('Apply and verify migrations before runtime access.');
      console.log(JSON.stringify(await inspectRuntimePrivileges(database, options.environment)));
    }
  });
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    console.error(
      JSON.stringify({
        error:
          error instanceof DatabaseOperationError
            ? error.message
            : 'Server database operation failed; inspect approved target and configuration.',
      }),
    );
    process.exitCode = 1;
  }
}
