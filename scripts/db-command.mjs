import { spawnSync } from 'node:child_process';
import { accessSync, constants, lstatSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isLocalTestDatabaseName } from '../packages/db/src/target.ts';

const entries = {
  db: 'packages/db/scripts/db.ts',
  seed: 'packages/db/scripts/seed.ts',
  content: 'packages/db/scripts/content.ts',
  integration: 'packages/db/src/database.integration.test.ts',
};

export function databaseInvocation(root, [entry, ...args]) {
  if (!Object.hasOwn(entries, entry)) throw new Error('Unknown database entry point.');
  const { values, tokens } = parseArgs({
    args,
    options: { db: { type: 'string' }, env: { type: 'string' } },
    strict: false,
    allowPositionals: true,
    tokens: true,
  });
  const options = tokens.filter((token) => token.kind === 'option');
  for (const name of ['db', 'env']) {
    if (options.filter((token) => token.name === name).length > 1)
      throw new Error('Repeated database configuration option.');
    if (options.some((token) => token.name === name) && !values[name]?.trim())
      throw new Error('Missing database configuration option value.');
  }
  const { db, env } = values;
  const staging = db === 'pfc_staging' || db === 'pfc_staging_test';
  const stagingCreation = staging && entry === 'db' && args[0] === 'create';
  if (staging && !stagingCreation && env === undefined)
    throw new Error('Staging requires an explicit --env file.');
  const path = resolve(
    root,
    env ??
      (!stagingCreation && (entry === 'integration' || isLocalTestDatabaseName(db ?? ''))
        ? '.env.qa.local'
        : '.env.local'),
  );
  try {
    if (!lstatSync(path).isFile()) throw new Error();
    accessSync(path, constants.R_OK);
  } catch {
    throw new Error('Database env file must be an existing readable regular file.');
  }
  const envOption = options.find((token) => token.name === 'env');
  const forwarded = args.filter(
    (_, index) =>
      !envOption ||
      (index !== envOption.index && (envOption.inlineValue || index !== envOption.index + 1)),
  );
  return { path, forwarded, entrypoint: resolve(root, entries[entry]) };
}

export function runDatabaseCommand(root, args, run = spawnSync, inherited = process.env) {
  const { path, forwarded, entrypoint } = databaseInvocation(root, args);
  const env = { ...inherited };
  // The selected file is authoritative; never inherit credentials or backup storage from another profile.
  delete env.DATABASE_URL;
  delete env.DATABASE_BACKUP_DIR;
  const dotenv = createRequire(import.meta.url).resolve('dotenv-cli/cli.js');
  const result = run(
    process.execPath,
    [dotenv, '--no-expand', '-e', path, '--', process.execPath, entrypoint, ...forwarded],
    {
      cwd: root,
      env,
      stdio: 'inherit',
      shell: false,
    },
  );
  if (result.error || result.status === null)
    throw new Error('Database command could not complete.');
  return result.status;
}

if (import.meta.main) {
  try {
    process.exitCode = runDatabaseCommand(
      fileURLToPath(new URL('../', import.meta.url)),
      process.argv.slice(2),
    );
  } catch {
    console.error(
      '[FAIL] Invalid database command or configuration; verify --db and the selected --env file.',
    );
    process.exitCode = 1;
  }
}
