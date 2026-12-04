import 'server-only';

import {
  applicationEnvironment,
  createVerifiedRuntimeDatabase,
  registerTodoCategoryModel,
  registerTodoModel,
  todoCategories,
} from '@pfc/db';

import type { TodoCategory, TodoItem } from './types';

async function registerModels() {
  const database = await createVerifiedRuntimeDatabase(process.env);
  return {
    todos: registerTodoModel(database),
    categories: registerTodoCategoryModel(database),
  };
}

const runtime = globalThis as typeof globalThis & {
  pfcTodoModels?: ReturnType<typeof registerModels>;
};

export function todoEnabled(): boolean {
  return applicationEnvironment(process.env) !== 'smoke';
}

function getModels() {
  if (!todoEnabled()) throw new Error('TODO access is disabled');

  // One lazy database instance shared by both models, including during HMR.
  runtime.pfcTodoModels ??= registerModels().catch((error: unknown) => {
    runtime.pfcTodoModels = undefined;
    throw error;
  });
  return runtime.pfcTodoModels;
}

export async function getTodoModel() {
  return (await getModels()).todos;
}

export async function listCategories(): Promise<TodoCategory[]> {
  const { categories } = await getModels();
  const rows = await categories.findAll({
    attributes: ['code', 'name'],
    order: [
      ['sortOrder', 'ASC'],
      ['code', 'ASC'],
    ],
  });
  return rows.map((row) => ({
    code: row.getDataValue('code'),
    name: row.getDataValue('name'),
  }));
}

export function categoriesReady(categories: readonly TodoCategory[]): boolean {
  const available = new Set(categories.map((category) => category.code));
  return todoCategories.rows.every((row) => available.has(row.code));
}

export async function listTodos(): Promise<TodoItem[]> {
  const todos = await getTodoModel();
  const rows = await todos.findAll({
    attributes: ['id', 'title', 'completed', 'categoryCode'],
    order: [
      ['createdAt', 'ASC'],
      ['id', 'ASC'],
    ],
  });
  return rows.map((row) => ({
    id: row.getDataValue('id'),
    title: row.getDataValue('title'),
    completed: row.getDataValue('completed'),
    categoryCode: row.getDataValue('categoryCode'),
  }));
}
