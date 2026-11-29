import { QueryTypes, type Sequelize, type Transaction } from 'sequelize';

import type { ContentPackage } from './content-package.ts';
import { planContent, type StoredContentTodo } from './content-plan.ts';
import { migrationStatus } from './migrations.ts';
import { DatabaseOperationError } from './target.ts';

async function readPlan(database: Sequelize, transaction: Transaction, content: ContentPackage) {
  const categories = await database.query<{ code: string }>(
    'SELECT code FROM public.todo_categories ORDER BY code',
    { type: QueryTypes.SELECT, transaction },
  );
  const rows = await database.query<StoredContentTodo>(
    'SELECT id, title, category_code AS "categoryCode", completed FROM public.todos WHERE id IN (:ids)',
    {
      replacements: { ids: content.rows.map((row) => row.id) },
      type: QueryTypes.SELECT,
      transaction,
    },
  );
  return planContent(
    content,
    rows,
    categories.map((row) => row.code),
  );
}

export async function runContentImport(
  database: Sequelize,
  content: ContentPackage,
  command: 'plan' | 'apply',
) {
  const status = await migrationStatus(database);
  if (status.pending.length || status.unknown.length) {
    throw new DatabaseOperationError(
      'Apply and verify all known migrations before content operations.',
    );
  }
  return database.transaction(async (transaction) => {
    if (command === 'plan') {
      await database.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY', {
        transaction,
      });
    } else {
      // Same lock order as the seed workflow; prevent concurrent changes during plan and insert.
      await database.query(
        'LOCK TABLE public.todo_categories, public.todos IN SHARE ROW EXCLUSIVE MODE',
        { transaction },
      );
    }
    const plan = await readPlan(database, transaction, content);
    if (command === 'plan' || plan.blocked) return { ...plan, changed: 0 };
    const inserts = new Set(
      plan.items.filter((item) => item.status === 'insert').map((item) => item.id),
    );
    let changed = 0;
    for (const row of content.rows) {
      if (!inserts.has(row.id)) continue;
      await database.query(
        'INSERT INTO public.todos (id, title, category_code, completed, created_at, updated_at) VALUES (:id, :title, :categoryCode, :completed, NOW(), NOW())',
        { replacements: row, transaction },
      );
      changed++;
    }
    const after = await readPlan(database, transaction, content);
    if (
      changed !== plan.counts.insert ||
      after.blocked ||
      after.counts.unchanged !== content.rows.length
    ) {
      throw new DatabaseOperationError(
        'Content post-import verification failed; transaction rolled back.',
      );
    }
    return { ...plan, changed, verifiedUnchanged: after.counts.unchanged };
  });
}
