import { legacyMarkerPrefix } from './migration-execution.ts';
import { DatabaseOperationError } from './target.ts';

export type MigrationStatus = {
  executed: string[];
  pending: string[];
  unknown: string[];
};

export function ledgerExists(kind: unknown): boolean {
  if (kind === null) return false;
  if (kind !== 'r') {
    throw new DatabaseOperationError(
      'Invalid migration ledger relation; expected a regular table.',
    );
  }
  return true;
}

// The ledger stores names, not execution timestamps. Validate membership as a
// contiguous registry prefix, independently of database collation or row order.
export function validateMigrationLedger(
  registry: readonly string[],
  applied: readonly unknown[],
): MigrationStatus {
  const known = new Set(registry);
  const seen = new Set<string>();

  for (const name of applied) {
    if (typeof name !== 'string' || !name.length) {
      throw new DatabaseOperationError('Invalid migration ledger entry.');
    }
    if (name.startsWith(legacyMarkerPrefix)) {
      throw new DatabaseOperationError(
        'Incomplete legacy migration; recovery inspection required.',
      );
    }
    if (!known.has(name)) {
      throw new DatabaseOperationError('Unknown migration ledger entries; migration refused.');
    }
    if (seen.has(name)) {
      throw new DatabaseOperationError('Duplicate migration ledger entries; migration refused.');
    }
    seen.add(name);
  }

  const executed = registry.slice(0, seen.size);
  if (executed.some((name) => !seen.has(name))) {
    throw new DatabaseOperationError('Migration ledger is not a contiguous registry prefix.');
  }

  return {
    executed,
    pending: registry.slice(seen.size),
    unknown: [],
  };
}
