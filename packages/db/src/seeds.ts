import { QueryTypes, type Sequelize, type Transaction } from 'sequelize';

import { migrationStatus } from './migrations.ts';
import { planSeed, type SeedSet, type StoredSeedRow } from './seed-plan.ts';
import { DatabaseOperationError } from './target.ts';

async function readRows(database: Sequelize, transaction: Transaction, set: SeedSet) {
  return database.query<StoredSeedRow>(
    `SELECT c.code, c.name, c.sort_order AS "sortOrder",
            c.seed_set AS "seedSet", c.seed_version AS "seedVersion",
            EXISTS (
              SELECT 1 FROM public.todos t
              WHERE t.category_code = c.code OR (c.code = 'other' AND t.category_code IS NULL)
            ) AS referenced
       FROM public.todo_categories c
      WHERE c.code IN (:codes) OR c.seed_set = :name
      ORDER BY c.code`,
    {
      replacements: { codes: set.rows.map((row) => row.code), name: set.name },
      type: QueryTypes.SELECT,
      transaction,
    },
  );
}

export async function runSeed(
  database: Sequelize,
  set: SeedSet,
  command: 'plan' | 'apply' | 'remove',
) {
  const status = await migrationStatus(database);
  if (status.pending.length || status.unknown.length) {
    throw new DatabaseOperationError(
      'Apply and verify all known migrations before seed operations.',
    );
  }
  return database.transaction(async (transaction) => {
    if (command === 'plan') {
      await database.query('SET TRANSACTION READ ONLY', { transaction });
    } else {
      // Serialize reference writes and prevent concurrent TODO changes during removal checks.
      await database.query(
        'LOCK TABLE public.todo_categories, public.todos IN SHARE ROW EXCLUSIVE MODE',
        {
          transaction,
        },
      );
    }
    const plan = planSeed(set, await readRows(database, transaction, set));
    if (command === 'plan') return plan;
    if (
      plan.unexpectedOwned.length ||
      plan.items.some((item) =>
        command === 'apply'
          ? item.apply === 'conflict'
          : item.remove === 'conflict' || item.remove === 'referenced',
      )
    ) {
      throw new DatabaseOperationError(
        'Seed conflict or referenced category; run seed plan. No changes applied.',
      );
    }
    let changed = 0;
    for (const item of plan.items) {
      if (command === 'apply' && item.apply === 'insert') {
        const row = set.rows.find((entry) => entry.code === item.code);
        if (!row) throw new DatabaseOperationError('Seed definition mismatch.');
        await database.query(
          'INSERT INTO public.todo_categories (code, name, sort_order, seed_set, seed_version) VALUES (:code, :name, :sortOrder, :seedSet, :seedVersion)',
          { replacements: { ...row, seedSet: set.name, seedVersion: set.version }, transaction },
        );
        changed++;
      }
      if (command === 'remove' && item.remove === 'delete') {
        await database.query(
          'DELETE FROM public.todo_categories WHERE code = :code AND seed_set = :name AND seed_version = :version',
          { replacements: { code: item.code, name: set.name, version: set.version }, transaction },
        );
        changed++;
      }
    }
    const after = planSeed(set, await readRows(database, transaction, set));
    if (
      after.unexpectedOwned.length ||
      after.items.some((item) =>
        command === 'apply' ? item.apply !== 'unchanged' : item.remove !== 'absent',
      )
    ) {
      throw new DatabaseOperationError(
        'Seed post-operation verification failed; transaction rolled back.',
      );
    }
    return { ...plan, changed };
  });
}
