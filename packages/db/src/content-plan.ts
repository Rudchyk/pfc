import { todoCategories } from '../seeds/reference/todo-categories.ts';
import type { ContentPackage, ContentTodo } from './content-package.ts';

export type StoredContentTodo = Omit<ContentTodo, 'categoryCode'> & {
  categoryCode: string | null;
};

export function planContent(
  content: ContentPackage,
  stored: readonly StoredContentTodo[],
  availableCategories: readonly string[],
) {
  const categories = new Set(availableCategories);
  const existing = new Map(stored.map((row) => [row.id, row]));
  const missingReferenceCodes = todoCategories.rows
    .filter((row) => !categories.has(row.code))
    .map((row) => row.code);
  const items = content.rows.map((row) => {
    const found = existing.get(row.id);
    const status = !categories.has(row.categoryCode)
      ? 'missing-category'
      : !found
        ? 'insert'
        : found.title === row.title &&
            found.categoryCode === row.categoryCode &&
            found.completed === row.completed
          ? 'unchanged'
          : 'conflict';
    return { id: row.id, categoryCode: row.categoryCode, status };
  });
  const counts = {
    insert: items.filter((item) => item.status === 'insert').length,
    unchanged: items.filter((item) => item.status === 'unchanged').length,
    conflict: items.filter((item) => item.status === 'conflict').length,
    missingCategory: items.filter((item) => item.status === 'missing-category').length,
  };
  return {
    package: content.manifest.id,
    schemaVersion: content.manifest.schemaVersion,
    items,
    counts,
    missingReferenceCodes,
    blocked: counts.conflict > 0 || counts.missingCategory > 0 || missingReferenceCodes.length > 0,
  };
}
