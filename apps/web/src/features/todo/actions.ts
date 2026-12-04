'use server';

import { randomUUID } from 'node:crypto';

import { revalidatePath } from 'next/cache';

import { categoriesReady, getTodoModel, listCategories, todoEnabled } from './database';
import type { TodoResult } from './types';
import { parseTodoMutation } from './validation';

export async function mutateTodo(input: unknown): Promise<TodoResult> {
  if (!todoEnabled()) return { ok: false, message: 'Модуль TODO вимкнено.' };

  const mutation = parseTodoMutation(input);
  if (!mutation) return { ok: false, message: 'Некоректні дані задачі.' };

  try {
    if (mutation.type === 'create' || mutation.type === 'edit') {
      const categories = await listCategories();
      if (!categoriesReady(categories)) {
        return { ok: false, message: 'Завантажте довідник категорій та оновіть сторінку.' };
      }
      if (!categories.some((category) => category.code === mutation.categoryCode)) {
        return { ok: false, message: 'Некоректна категорія задачі.' };
      }
    }

    const todos = await getTodoModel();
    let affected = 1;

    switch (mutation.type) {
      case 'create':
        await todos.create({
          id: randomUUID(),
          title: mutation.title,
          completed: false,
          categoryCode: mutation.categoryCode,
        });
        break;
      case 'edit':
        [affected] = await todos.update(
          { title: mutation.title, categoryCode: mutation.categoryCode },
          { where: { id: mutation.id } },
        );
        break;
      case 'complete':
        [affected] = await todos.update(
          { completed: mutation.completed },
          { where: { id: mutation.id } },
        );
        break;
      case 'delete':
        affected = await todos.destroy({ where: { id: mutation.id } });
        break;
    }

    if (!affected) {
      revalidatePath('/');
      return { ok: false, message: 'Задачу не знайдено. Оновіть список.' };
    }
  } catch {
    return { ok: false, message: 'Не вдалося зберегти зміни. Спробуйте ще раз.' };
  }

  revalidatePath('/');
  return { ok: true };
}
