import { withVerifiedDatabase } from '../src/operations.ts';
import { parseSeedInvocation, seedSets } from '../src/seed-plan.ts';
import { runSeed } from '../src/seeds.ts';
import {
  assertStagingContentTarget,
  DatabaseOperationError,
  resolveLocalTarget,
} from '../src/target.ts';

try {
  const invocation = parseSeedInvocation(process.argv.slice(2));
  if (invocation.command === 'list') {
    console.log(
      JSON.stringify(
        seedSets.map(({ name, kind, version, rows }) => ({
          name,
          kind,
          version,
          rows: rows.length,
        })),
        null,
        2,
      ),
    );
  } else {
    const target = resolveLocalTarget(invocation.db, process.env);
    if (invocation.command !== 'plan') assertStagingContentTarget(target.name);
    const result = await withVerifiedDatabase(target, (database) =>
      runSeed(database, invocation.set, invocation.command),
    );
    console.log(JSON.stringify(result, null, 2));
    console.log('[PASS] seed ' + invocation.command + ': ' + target.name);
  }
} catch (error) {
  console.error(
    '[FAIL] ' +
      (error instanceof DatabaseOperationError
        ? error.message
        : 'Seed operation failed; check arguments, configuration, migrations and local PostgreSQL.'),
  );
  process.exitCode = 1;
}
