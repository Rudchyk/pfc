import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, lstatSync, existsSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { todoCategories } from '../packages/db/seeds/reference/todo-categories.ts';
import { withDatabaseOperationLock } from '../packages/db/src/database-operation-lock.ts';
import { assertIntegrationBaseline } from '../packages/db/src/integration-target.ts';
import { migrationStatus } from '../packages/db/src/migrations.ts';
import { registerTodoCategoryModel } from '../packages/db/src/models/todo-category.ts';
import { registerTodoModel } from '../packages/db/src/models/todo.ts';
import { withVerifiedDatabase } from '../packages/db/src/operations.ts';
import { runSeed } from '../packages/db/src/seeds.ts';
import { resolveLocalTarget } from '../packages/db/src/target.ts';
import {
  assertRuntimeEnvironment,
  expectedRuntimeEnvironment,
  findRuntime,
} from './release-runtime.mjs';
import { parseStartOptions, runtimeEnvironment, verifyRelease } from './start-linux.mjs';
import { verifiedStaticTarget } from './static-release-verification.mjs';

const dbName = 'pfc_staging_test';
const profiles = ['desktop', 'mobile'];

export function parseE2eOptions(args) {
  const options = parseStartOptions(args);
  if (options.app === 'web' && options.env === undefined)
    throw new Error('Explicit staging-test --env=<path> is required.');
  return options;
}

export function resolveE2eTarget(runtime) {
  let url;
  try {
    url = new URL(runtime.DATABASE_URL ?? '');
  } catch {
    throw new Error('Invalid staging-test runtime configuration.');
  }
  // The existing runtime loader has already validated/adapted the explicit file.
  if (url.pathname !== '/' + dbName || url.hostname !== 'host.docker.internal')
    throw new Error('E2E requires the exact local staging-test database.');
  url.hostname = '127.0.0.1';
  return resolveLocalTarget(dbName, { DATABASE_URL: url.href });
}

async function baseline(database, todos, categories) {
  const status = await migrationStatus(database);
  assertIntegrationBaseline(status, {
    todos: String(await todos.count()),
    categories: String(await categories.count()),
  });
  return status;
}

export function ownedTodoFilter(marker, titles) {
  return { categoryCode: marker, title: titles };
}

export async function runScenario(
  database,
  original,
  todos,
  categories,
  checkRuntime,
  runBrowser,
  context,
  { readBaseline = baseline, seed = runSeed } = {},
) {
  const marker = 'e2e-' + randomUUID();
  const titles = [marker + ' original', marker + ' edited'];
  const markerRow = {
    code: marker,
    name: marker,
    sortOrder: 1000,
    seedSet: null,
    seedVersion: null,
  };
  if (!isDeepStrictEqual(await readBaseline(database, todos, categories), original))
    throw new Error('Migration ledger changed before scenario.');
  checkRuntime();
  let seeded = false;
  let markerCreated = false;
  let scenarioFailed = false;
  let scenarioError;
  let cleanupFailed = false;
  try {
    await seed(database, todoCategories, 'apply');
    seeded = true;
    await categories.create(markerRow);
    markerCreated = true;
    checkRuntime();
    await runBrowser({ ...context, marker, titles });
    checkRuntime();
    if ((await todos.count()) !== 0)
      throw new Error('Browser CRUD did not leave the TODO table empty.');
  } catch (error) {
    scenarioFailed = true;
    scenarioError = error;
  } finally {
    // Never delete unrelated rows, even on browser failure. Seed service rejects conflicts.
    try {
      if (markerCreated) {
        await todos.destroy({ where: ownedTodoFilter(marker, titles) });
        await categories.destroy({ where: markerRow });
      }
      if (seeded) await seed(database, todoCategories, 'remove');
      if (!isDeepStrictEqual(await readBaseline(database, todos, categories), original))
        cleanupFailed = true;
    } catch {
      cleanupFailed = true;
    }
  }
  if (cleanupFailed)
    throw new Error(
      'E2E cleanup/baseline verification failed; stop and inspect the isolated database.',
    );
  if (scenarioFailed) throw scenarioError;
}

function reportDirectory(root) {
  let parent = root;
  for (const name of ['tmp', 'e2e']) {
    parent = join(parent, name);
    if (!existsSync(parent)) mkdirSync(parent);
    if (!lstatSync(parent).isDirectory())
      throw new Error('E2E report storage must be a regular directory.');
  }
  return mkdtempSync(join(parent, new Date().toISOString().replaceAll(':', '-') + '_'));
}

function runBrowser({ root, directory, profile, url, marker, titles, seoIndexable, app = 'web' }) {
  const require = createRequire(import.meta.url);
  const cli = join(dirname(require.resolve('@playwright/test/package.json')), 'cli.js');
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) =>
      /^(PATH|HOME|USER|USERNAME|USERPROFILE|HOMEDRIVE|HOMEPATH|SYSTEMROOT|WINDIR|COMSPEC|PROGRAMFILES|PROGRAMFILES\(X86\)|PROGRAMW6432|LOCALAPPDATA|APPDATA|TEMP|TMP|TMPDIR|LANG|LC_.*|XDG_.*|DISPLAY|WAYLAND_DISPLAY|PATHEXT|LD_LIBRARY_PATH|PLAYWRIGHT_BROWSERS_PATH)$/i.test(
        key,
      ),
    ),
  );
  const result = spawnSync(
    process.execPath,
    [cli, 'test', '--config=scripts/playwright.config.mjs', '--project=' + profile],
    {
      cwd: root,
      shell: false,
      stdio: 'inherit',
      timeout: 180000,
      env: {
        ...env,
        PFC_E2E_URL: url,
        PFC_E2E_APP: app,
        ...(app === 'web'
          ? { PFC_E2E_MARKER: marker, PFC_E2E_ORIGINAL: titles[0], PFC_E2E_EDITED: titles[1] }
          : {}),
        PFC_E2E_REPORT: join(directory, profile),
        PFC_E2E_SEO_INDEXABLE: seoIndexable ? '1' : '0',
      },
    },
  );
  if (result.error || result.status !== 0)
    throw new Error('Browser scenario failed; inspect local Playwright reports.');
}

async function staticE2e(root, options, { releasesDir, runtime, browser, staticFetch }) {
  const target = await verifiedStaticTarget(root, options, {
    releasesDir,
    runtime,
    request: staticFetch,
  });
  await target.check();
  const directory = reportDirectory(root);
  const summary = {
    app: 'astro',
    release: target.container.name,
    revision: target.container.revision,
    sha256: target.container.digest,
    runtimeProfile: 'static',
    target: target.url,
    status: 'INCOMPLETE',
    results: [],
  };
  try {
    for (const profile of profiles) {
      summary.results.push({ profile, status: 'FAIL' });
      await target.check();
      await browser({ root, directory, profile, url: target.url, app: 'astro' });
      await target.check();
      summary.results.at(-1).status = 'PASS';
      console.log('[PASS] ' + profile + ' Astro E2E and archive HTTP identity');
    }
    summary.status = 'PASS';
  } catch (error) {
    summary.status = 'FAIL';
    throw error;
  } finally {
    writeFileSync(join(directory, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
    console.log('Playwright reports: ' + directory);
  }
  return summary;
}

export async function e2eLinux(
  root,
  args,
  {
    releasesDir = process.env.RELEASES_DIR,
    runtime = (options) =>
      findRuntime(options, undefined, undefined, options.app === 'astro' ? 'static' : 'explicit'),
    loadRuntime = runtimeEnvironment,
    compareEnvironment = assertRuntimeEnvironment,
    databaseRun = withVerifiedDatabase,
    browser = runBrowser,
    staticFetch = fetch,
  } = {},
) {
  const options = parseE2eOptions(args);
  if (options.app === 'astro')
    return staticE2e(root, options, { releasesDir, runtime, browser, staticFetch });
  const config = loadRuntime(root, options.env, options.app);
  const target = resolveE2eTarget(config);
  const expected = expectedRuntimeEnvironment(options.app, config);
  const container = runtime(options);
  const name = options.release ?? container.name;
  const release = await verifyRelease(root, name, releasesDir, options.app);
  if (
    container.name !== name ||
    container.revision !== release.revision ||
    container.digest !== release.digest
  )
    throw new Error('Running runtime does not match the verified release.');
  options.release = name;
  const checkRuntime = () => {
    if (!isDeepStrictEqual(runtime(options), container))
      throw new Error('Running runtime changed during E2E.');
    compareEnvironment(container.id, expected);
  };
  checkRuntime();
  const url = 'http://127.0.0.1:' + options.port;
  const directory = reportDirectory(root);
  const summary = {
    release: name,
    revision: release.revision,
    sha256: release.digest,
    runtimeProfile: 'staging-test',
    database: dbName,
    target: url,
    status: 'INCOMPLETE',
    results: [],
  };
  try {
    await databaseRun(target, async (database) => {
      await withDatabaseOperationLock(database, async () => {
        const todos = registerTodoModel(database);
        const categories = registerTodoCategoryModel(database);
        const original = await baseline(database, todos, categories);
        for (const profile of profiles) {
          summary.results.push({ profile, status: 'FAIL', baseline: 'UNVERIFIED' });
          await runScenario(database, original, todos, categories, checkRuntime, browser, {
            root,
            directory,
            profile,
            url,
            seoIndexable: config.SEO_INDEXABLE === 'true',
          });
          Object.assign(summary.results.at(-1), { status: 'PASS', baseline: 'PASS' });
          console.log('[PASS] ' + profile + ' E2E and schema-only baseline');
        }
      });
    });
    summary.status = 'PASS';
  } catch {
    summary.status = 'FAIL';
    // Never expose driver errors or URL credentials.
    throw new Error(
      'E2E failed; inspect local reports and verify the staging-test baseline before retrying.',
    );
  } finally {
    writeFileSync(join(directory, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
    console.log('Playwright reports: ' + directory);
  }
  return summary;
}

if (import.meta.main) {
  try {
    await e2eLinux(fileURLToPath(new URL('../', import.meta.url)), process.argv.slice(2));
  } catch (error) {
    console.error('[FAIL] ' + error.message);
    process.exitCode = 1;
  }
}
