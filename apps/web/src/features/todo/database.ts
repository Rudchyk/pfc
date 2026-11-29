import 'server-only';

import { createDatabase, registerTodoModel } from '@pfc/db';

import type { TodoItem } from './types';

const runtime = globalThis as typeof globalThis & {
  pfcTodoModel?: ReturnType<typeof registerTodoModel>;
};

export function todoEnabled(): boolean {
  // The unauthenticated reference module is restricted to local development.
  return process.env.NODE_ENV === 'development';
}

export function getTodoModel() {
  if (!todoEnabled()) throw new Error('TODO access is disabled');

  // Initialize the model lazily on the first authorized request, never on import.
  runtime.pfcTodoModel ??= registerTodoModel(createDatabase(process.env.DATABASE_URL));
  return runtime.pfcTodoModel;
}

export async function listTodos(): Promise<TodoItem[]> {
  const rows = await getTodoModel().findAll({
    attributes: ['id', 'title', 'completed'],
    order: [
      ['createdAt', 'ASC'],
      ['id', 'ASC'],
    ],
  });
  return rows.map((row) => ({
    id: row.getDataValue('id'),
    title: row.getDataValue('title'),
    completed: row.getDataValue('completed'),
  }));
}
