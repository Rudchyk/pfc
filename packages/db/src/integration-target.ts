import { parseArgs } from 'node:util';

import { DatabaseOperationError, resolveLocalTarget, type DatabaseTarget } from './target.ts';

export function resolveIntegrationTarget(argv: string[], env: NodeJS.ProcessEnv): DatabaseTarget {
  const { values, tokens } = parseArgs({
    args: argv,
    options: { db: { type: 'string' } },
    strict: true,
    allowPositionals: false,
    tokens: true,
  });
  const name = values.db;
  if (
    tokens.filter((token) => token.kind === 'option').length !== 1 ||
    !name ||
    name.trim() !== name ||
    !/^pfc_test(?:_[a-z0-9_]+)?$/.test(name) ||
    name.length > 63
  ) {
    throw new DatabaseOperationError('Explicit test-only --db is required.');
  }
  return resolveLocalTarget(name, env);
}

export function assertIntegrationBaseline(
  status: { executed: string[]; pending: string[]; unknown: string[] },
  counts: { todos: string; categories: string } | undefined,
): void {
  if (!status.executed.length || status.pending.length || status.unknown.length) {
    throw new DatabaseOperationError(
      'Integration database must have all known migrations applied.',
    );
  }
  if (counts?.todos !== '0' || counts.categories !== '0') {
    throw new DatabaseOperationError(
      'Integration database must be empty of TODO and category data; inspect without automatic cleanup.',
    );
  }
}
