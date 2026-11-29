import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { withVerifiedDatabase } from '../src/operations.ts';
import { branchDatabaseName, DatabaseOperationError, resolveLocalTarget } from '../src/target.ts';

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { branch: { type: 'string' } },
    strict: true,
    allowPositionals: false,
  });
  const target = resolveLocalTarget(branchDatabaseName(values.branch), process.env);
  await withVerifiedDatabase(target, async () => {});

  const root = fileURLToPath(new URL('../../../', import.meta.url));
  const turbo = fileURLToPath(new URL('../../../node_modules/turbo/bin/turbo', import.meta.url));
  console.log('Development database: ' + target.name);

  const env = { ...process.env, DATABASE_URL: target.url };
  const child = spawn(process.execPath, [turbo, 'run', 'dev', '--filter=@pfc/web'], {
    cwd: root,
    env,
    stdio: 'inherit',
    shell: false,
  });

  // The foreground child shares the terminal; wait for its exit, never detach it.
  await new Promise<void>((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      process.exitCode = code ?? (signal === 'SIGINT' ? 130 : 1);
      resolve();
    });
  });
}

try {
  await main();
} catch (error) {
  console.error(
    '[FAIL] ' +
      (error instanceof DatabaseOperationError
        ? error.message
        : 'Branch development startup failed; verify the target database and local tooling.'),
  );
  process.exitCode = 1;
}
