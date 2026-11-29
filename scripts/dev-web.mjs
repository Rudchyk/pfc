import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

export function parseInvocation(argv) {
  const [mode, ...args] = argv;
  if (mode !== 'working' && mode !== 'branch') {
    throw new Error('Unsupported development mode.');
  }

  const { values, tokens } = parseArgs({
    args,
    options: {
      port: { type: 'string' },
      ...(mode === 'branch' ? { branch: { type: 'string' } } : {}),
    },
    strict: true,
    allowPositionals: false,
    tokens: true,
  });

  const names = tokens.map((token) => token.name);
  if (new Set(names).size !== names.length) {
    throw new Error('Development options must not be repeated.');
  }

  const rawPort = values.port ?? '3000';
  const port = Number(rawPort);
  if (
    rawPort.trim() !== rawPort ||
    !/^[1-9][0-9]{0,4}$/.test(rawPort) ||
    port < 1024 ||
    port > 65535
  ) {
    throw new Error('Port must be a decimal integer from 1024 to 65535.');
  }

  if (mode === 'branch' && !values.branch) {
    throw new Error('Explicit issue-linked --branch is required.');
  }

  return { mode, port, branch: values.branch };
}

export function devArguments(port) {
  const turbo = fileURLToPath(new URL('../node_modules/turbo/bin/turbo', import.meta.url));
  return [
    turbo,
    'run',
    'dev',
    '--filter=@pfc/web',
    '--',
    '--hostname',
    'localhost',
    '--port',
    String(port),
  ];
}

async function main({ mode, port, branch }) {
  let env = { ...process.env };

  if (mode === 'branch') {
    const { branchDatabaseName, resolveLocalTarget, DatabaseOperationError } = await import(
      '../packages/db/src/target.ts'
    );
    const { withVerifiedDatabase } = await import('../packages/db/src/operations.ts');
    try {
      const target = resolveLocalTarget(branchDatabaseName(branch), env);
      await withVerifiedDatabase(target, async () => {});
      env = { ...env, DATABASE_URL: target.url };
      console.log('Development database: ' + target.name);
    } catch (error) {
      if (error instanceof DatabaseOperationError) {
        console.error('[FAIL] ' + error.message);
        process.exitCode = 1;
        return;
      }
      throw error;
    }
  }

  console.log('Development web: http://localhost:' + port);
  const child = spawn(process.execPath, devArguments(port), {
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    env,
    stdio: 'inherit',
    shell: false,
  });

  await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      process.exitCode = code ?? (signal === 'SIGINT' ? 130 : 1);
      resolve();
    });
  });
}

if (import.meta.main) {
  let invocation;
  try {
    // Argument validation is separate so its safe errors can be displayed.
    invocation = parseInvocation(process.argv.slice(2));
  } catch (error) {
    console.error('[FAIL] ' + error.message);
    process.exitCode = 1;
  }

  if (invocation) {
    try {
      await main(invocation);
    } catch {
      console.error('[FAIL] Development startup failed; verify target, port and local tooling.');
      process.exitCode = 1;
    }
  }
}
