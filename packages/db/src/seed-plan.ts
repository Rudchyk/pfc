import { parseArgs } from 'node:util';

import { todoCategories } from '../seeds/reference/todo-categories.ts';
import { DatabaseOperationError } from './target.ts';

export type SeedRow = {
  code: string;
  name: string;
  sortOrder: number;
};

export type SeedSet = {
  name: string;
  kind: 'reference' | 'demo';
  version: number;
  rows: readonly SeedRow[];
};

export type StoredSeedRow = SeedRow & {
  seedSet: string | null;
  seedVersion: number | null;
  referenced: boolean;
};

export const seedSets: readonly SeedSet[] = [todoCategories];

export function findSeedSet(name: string | undefined): SeedSet {
  const set = seedSets.find((item) => item.name === name);
  if (!set) throw new DatabaseOperationError('Explicit registered --set is required.');
  return set;
}

type SeedInvocation =
  { command: 'list' } | { command: 'plan' | 'apply' | 'remove'; set: SeedSet; db: string };

export function parseSeedInvocation(argv: string[]): SeedInvocation {
  const { values, positionals, tokens } = parseArgs({
    args: argv,
    options: { db: { type: 'string' }, set: { type: 'string' }, confirm: { type: 'string' } },
    strict: true,
    allowPositionals: true,
    tokens: true,
  });
  const options = tokens.filter((token) => token.kind === 'option').map((token) => token.name);
  if (new Set(options).size !== options.length) {
    throw new DatabaseOperationError('Seed options must not be repeated.');
  }
  const [command] = positionals;
  if (positionals.length !== 1) throw new DatabaseOperationError('Expected a seed command.');
  if (command === 'list') {
    if (options.length) throw new DatabaseOperationError('Seed list accepts no options.');
    return { command };
  }
  if (command !== 'plan' && command !== 'apply' && command !== 'remove') {
    throw new DatabaseOperationError('Expected list, plan, apply or remove.');
  }
  const set = findSeedSet(values.set);
  if (!values.db) throw new DatabaseOperationError('Explicit allowed --db is required.');
  if (command === 'plan' ? values.confirm !== undefined : values.confirm !== values.db) {
    throw new DatabaseOperationError('Plan is read-only; writes require --confirm matching --db.');
  }
  return { command, set, db: values.db };
}

export function planSeed(set: SeedSet, stored: readonly StoredSeedRow[]) {
  const items = set.rows.map((row) => {
    const existing = stored.find((item) => item.code === row.code);
    const owned =
      existing?.seedSet === set.name &&
      existing.seedVersion === set.version &&
      existing.name === row.name &&
      existing.sortOrder === row.sortOrder;
    return {
      code: row.code,
      apply: !existing ? 'insert' : owned ? 'unchanged' : 'conflict',
      remove: !existing
        ? 'absent'
        : !owned
          ? 'conflict'
          : existing.referenced
            ? 'referenced'
            : 'delete',
    } as const;
  });
  const unexpectedOwned = stored
    .filter((row) => row.seedSet === set.name && !set.rows.some((item) => item.code === row.code))
    .map((row) => row.code);
  return { set: set.name, version: set.version, items, unexpectedOwned };
}
