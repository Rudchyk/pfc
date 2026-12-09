import { readFileSync, realpathSync, statSync } from 'node:fs';
import { hostname } from 'node:os';
import { isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { restore } from '../src/backup.ts';
import { createRegular, listRegular, regularArchive, retainRegular } from '../src/server-backup.ts';
import { loadContentPackage } from '../src/content-package.ts';
import { runContentImport } from '../src/content-import.ts';
import { withDatabaseOperationLock } from '../src/database-operation-lock.ts';
import { findSeedSet, seedSets } from '../src/seed-plan.ts';
import { runSeed } from '../src/seeds.ts';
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
      file: { type: 'string' },
      set: { type: 'string' },
      package: { type: 'string' },
      'content-root': { type: 'string' },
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
  const file = values.file;
  if ((command === 'regular-restore') !== (file !== undefined) || file === '')
    throw new DatabaseOperationError('Restore needs an explicit archive filename only.');
  const seed = ['seed-plan', 'seed-apply', 'seed-remove'].includes(command);
  const content = ['content-plan', 'content-apply'].includes(command);
  const contentRoot = values['content-root'];
  const packagePath = values.package;
  const set = seed ? findSeedSet(values.set) : undefined;
  if (
    (!seed && values.set !== undefined) ||
    (content
      ? !contentRoot || !packagePath || !isAbsolute(contentRoot) || !isAbsolute(packagePath)
      : contentRoot !== undefined || packagePath !== undefined)
  )
    throw new DatabaseOperationError(
      'Specify only the options required by the selected data operation.',
    );
  if (
    positionals.length !== 1 ||
    (![
      'plan',
      'backup',
      'migrate',
      'runtime-check',
      'runtime-grant',
      'regular-backup',
      'regular-list',
      'regular-restore',
      'retention-plan',
      'retention-apply',
    ].includes(command) &&
      !seed &&
      !content) ||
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
  const migrationWrite = command === 'backup' || command === 'migrate';
  const dataWrite =
    ['regular-backup', 'regular-restore', 'retention-apply'].includes(command) ||
    command === 'runtime-grant' ||
    command === 'seed-apply' ||
    command === 'seed-remove' ||
    command === 'content-apply';
  if (
    migrationWrite
      ? !confirm || !/^[a-f0-9]{64}$/.test(confirm)
      : dataWrite
        ? confirm !== db
        : confirm !== undefined
  )
    throw new DatabaseOperationError(
      'Migration writes require the plan hash; data writes require exact database confirmation.',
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
    file,
    confirm,
    set,
    contentRoot,
    packagePath,
  };
}

export function verifyArtifact(release: string, revision: string, contents: string) {
  const identity: unknown = JSON.parse(contents);
  if (
    !identity ||
    typeof identity !== 'object' ||
    JSON.stringify(identity) !== JSON.stringify({ kind: 'db-toolkit', release, revision })
  )
    throw new DatabaseOperationError('DB toolkit artifact identity mismatch.');
}

function privateDirectory(path: string) {
  const directory = realpathSync(path);
  const info = statSync(directory);
  const fromArtifact = relative(realpathSync(artifactRoot), directory);
  if (
    directory !== resolve(path) ||
    !info.isDirectory() ||
    info.uid !== process.getuid?.() ||
    (info.mode & 0o777) !== 0o700 ||
    (!fromArtifact.startsWith('..' + '/') && fromArtifact !== '..' && !isAbsolute(fromArtifact))
  )
    throw new DatabaseOperationError(
      'Use a private operator-owned 0700 directory outside the artifact.',
    );
  return directory;
}

export function nodeSupported(version: string): boolean {
  const match = /^v24\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})$/.exec(version);
  return match !== null && match[0] === version && Number(match[1]) >= 23;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === 'seed-list') {
    console.log(
      JSON.stringify(
        seedSets.map(({ name, kind, version, rows }) => ({
          name,
          kind,
          version,
          rows: rows.length,
        })),
      ),
    );
    return;
  }
  const options = parseServerOptions(args);
  if (
    process.platform !== 'linux' ||
    process.arch !== 'x64' ||
    !nodeSupported(process.version) ||
    process.getuid?.() === 0 ||
    hostname() !== options.host
  )
    throw new DatabaseOperationError(
      'Use Node >=24.23.0 <25 on Linux/amd64 on the explicitly selected host as an unprivileged operator.',
    );
  verifyArtifact(
    options.release,
    options.revision,
    readFileSync(new URL('../db-release.json', import.meta.url), 'utf8'),
  );
  const backupDirectory = privateDirectory(options.backupDirectory);
  const content =
    options.contentRoot && options.packagePath
      ? await loadContentPackage(options.packagePath, privateDirectory(options.contentRoot))
      : undefined;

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
  if (options.command === 'regular-list') {
    console.log(JSON.stringify(await listRegular(backupDirectory, target.name)));
    return;
  }
  if (options.command === 'retention-plan') {
    console.log(JSON.stringify(await retainRegular(backupDirectory, target.name, false)));
    return;
  }
  await withVerifiedDatabase(target, async (database) => {
    const readPlan = () => serverPlan(database, target, context);
    const verifyPlan = async () => requirePlan((await readPlan()).confirmation, options.confirm);
    if (options.command === 'regular-backup') {
      const archive = await withDatabaseOperationLock(database, () =>
        createRegular(target, backupDirectory),
      );
      console.log(JSON.stringify({ archive, database: target.name }));
    } else if (options.command === 'regular-restore') {
      await withDatabaseOperationLock(database, async () =>
        restore(
          database,
          target,
          await regularArchive(backupDirectory, target.name, options.file ?? ''),
        ),
      );
      console.log(JSON.stringify({ restored: options.file, database: target.name }));
    } else if (options.command === 'retention-apply') {
      console.log(
        JSON.stringify(
          await withDatabaseOperationLock(database, () =>
            retainRegular(backupDirectory, target.name, true),
          ),
        ),
      );
    } else if (options.command === 'plan') {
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
    } else if (options.set || content) {
      await withDatabaseOperationLock(database, async () => {
        const plan = await readPlan();
        if (plan.status.pending.length)
          throw new DatabaseOperationError('Apply and verify migrations before data operations.');
        if (options.set) {
          const command =
            options.command === 'seed-plan'
              ? 'plan'
              : options.command === 'seed-apply'
                ? 'apply'
                : 'remove';
          console.log(JSON.stringify(await runSeed(database, options.set, command)));
        } else if (content) {
          const report = await runContentImport(
            database,
            content,
            options.command === 'content-plan' ? 'plan' : 'apply',
          );
          console.log(JSON.stringify(report));
          if (report.blocked)
            throw new DatabaseOperationError(
              'Content conflicts or missing categories; no changes applied.',
            );
        }
      });
    } else {
      const plan = await readPlan();
      if (plan.status.pending.length)
        throw new DatabaseOperationError('Apply and verify migrations before runtime access.');
      if (options.command === 'runtime-grant') {
        const { runtime } = serverDatabase(options.environment);
        await withDatabaseOperationLock(database, async () => {
          if ((await readPlan()).status.pending.length)
            throw new DatabaseOperationError('Migration plan changed.');
          await database.transaction(async (transaction) => {
            // The role name comes exclusively from the fixed server contract.
            await database.query(
              `GRANT SELECT, INSERT, UPDATE, DELETE ON public.todos TO "${runtime}"`,
              { transaction },
            );
            await database.query(`GRANT SELECT ON public.todo_categories TO "${runtime}"`, {
              transaction,
            });
          });
        });
      }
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
