import type { TodoMutation } from './types';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseTodoMutation(input: unknown): TodoMutation | null {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return null;

  const value = input as Record<string, unknown>;
  const title = typeof value.title === 'string' ? value.title.trim() : '';
  const validTitle = title.length > 0 && title.length <= 255 && !title.includes('\0');

  const categoryCode = value.categoryCode;
  const validCategory =
    typeof categoryCode === 'string' &&
    categoryCode.length <= 64 &&
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(categoryCode) &&
    categoryCode.trim() === categoryCode;

  if (value.type === 'create') {
    return validTitle && validCategory ? { type: 'create', title, categoryCode } : null;
  }

  const id = value.id;
  if (typeof id !== 'string' || id.length !== 36 || !uuid.test(id)) return null;

  switch (value.type) {
    case 'edit':
      return validTitle && validCategory ? { type: 'edit', id, title, categoryCode } : null;
    case 'complete':
      return typeof value.completed === 'boolean'
        ? { type: 'complete', id, completed: value.completed }
        : null;
    case 'delete':
      return { type: 'delete', id };
    default:
      return null;
  }
}
