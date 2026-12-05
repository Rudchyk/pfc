import { loadContentPackage, parseContentInvocation } from '../src/content-package.ts';
import { runContentImport } from '../src/content-import.ts';
import { withVerifiedDatabase } from '../src/operations.ts';
import {
  assertStagingContentTarget,
  DatabaseOperationError,
  resolveLocalTarget,
} from '../src/target.ts';

try {
  const invocation = parseContentInvocation(process.argv.slice(2));
  const content = await loadContentPackage(invocation.packagePath);
  if (invocation.command === 'validate') {
    console.log(JSON.stringify({ ...content.manifest, rows: content.rows.length }, null, 2));
    console.log('[PASS] content validate');
  } else {
    const target = resolveLocalTarget(invocation.db, process.env);
    if (invocation.command !== 'plan') assertStagingContentTarget(target.name);
    const report = await withVerifiedDatabase(target, (database) =>
      runContentImport(database, content, invocation.command),
    );
    console.log(JSON.stringify(report, null, 2));
    if (report.blocked) {
      throw new DatabaseOperationError(
        'Content conflicts or missing categories; no changes applied.',
      );
    }
    console.log('[PASS] content ' + invocation.command + ': ' + target.name);
  }
} catch (error) {
  console.error(
    '[FAIL] ' +
      (error instanceof DatabaseOperationError
        ? error.message
        : 'Content operation failed; check package, configuration, migrations and local PostgreSQL.'),
  );
  process.exitCode = 1;
}
