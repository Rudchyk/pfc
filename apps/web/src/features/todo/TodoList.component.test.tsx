import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';

import { recordTodoCreated } from '@/features/analytics/events';
import { LoadingProvider } from '@/providers/LoadingProvider';
import { NotificationProvider } from '@/providers/NotificationProvider';

import { mutateTodo } from './actions';
import { TodoList } from './TodoList';
import type { TodoItem } from './types';

vi.mock('./actions', () => ({ mutateTodo: vi.fn() }));
vi.mock('@/features/analytics/events', () => ({ recordTodoCreated: vi.fn() }));

const action = vi.mocked(mutateTodo);
const categories = [
  { code: 'electronics', name: 'Електроніка' },
  { code: 'other', name: 'Інше' },
];
const item: TodoItem = {
  id: 'f1ac5723-6bb6-48a3-a02a-39bdcba1cc01',
  title: 'Купити ноутбук',
  categoryCode: 'electronics',
  completed: false,
};

beforeEach(() => {
  action.mockReset();
  vi.mocked(recordTodoCreated).mockClear();
  action.mockResolvedValue({ ok: true });
});

function renderTodos(todos: TodoItem[] = [], categoriesAvailable = true) {
  const user = userEvent.setup();
  render(
    <LoadingProvider>
      <NotificationProvider>
        <TodoList
          todos={todos}
          categories={categoriesAvailable ? categories : []}
          categoriesAvailable={categoriesAvailable}
        />
      </NotificationProvider>
    </LoadingProvider>,
  );
  return user;
}

test('renders empty state and creates a trimmed title with default category', async () => {
  const user = renderTodos();
  expect(screen.getByText('Задач поки немає. Додайте першу.')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Додати задачу' }));
  const dialog = screen.getByRole('dialog', { name: 'Нова задача' });
  const save = within(dialog).getByRole('button', { name: 'Зберегти' });
  const title = within(dialog).getByRole('textbox', { name: /Назва задачі/ });
  expect(within(dialog).getByRole('combobox', { name: /Категорія/ })).toHaveTextContent('Інше');
  expect(save).toBeDisabled();
  await user.type(title, '   ');
  expect(save).toBeDisabled();
  expect(action).not.toHaveBeenCalled();
  await user.type(title, 'Купити подарунок  ');
  await user.click(save);
  expect(action).toHaveBeenCalledExactlyOnceWith({
    type: 'create',
    title: 'Купити подарунок',
    categoryCode: 'other',
  });
  expect(await screen.findByText('Задачу створено.')).toBeInTheDocument();
  expect(recordTodoCreated).toHaveBeenCalledExactlyOnceWith();
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
});

test('renders categories and edits an existing task through the real select', async () => {
  const user = renderTodos([item]);
  expect(screen.getByText('Електроніка')).toBeInTheDocument();
  expect(screen.getByText('Виконано 0 із 1')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Редагувати: ' + item.title }));
  const dialog = screen.getByRole('dialog', { name: 'Редагувати задачу' });
  const title = within(dialog).getByRole('textbox', { name: /Назва задачі/ });
  expect(title).toHaveValue(item.title);
  const select = within(dialog).getByRole('combobox', { name: /Категорія/ });
  expect(select).toHaveTextContent('Електроніка');
  await user.clear(title);
  await user.type(title, 'Купити подарунок');
  await user.click(select);
  await user.click(await screen.findByRole('option', { name: 'Інше' }));
  await user.click(within(dialog).getByRole('button', { name: 'Зберегти' }));
  expect(action).toHaveBeenCalledExactlyOnceWith({
    type: 'edit',
    id: item.id,
    title: 'Купити подарунок',
    categoryCode: 'other',
  });
  expect(await screen.findByText('Задачу оновлено.')).toBeInTheDocument();
  expect(recordTodoCreated).not.toHaveBeenCalled();
});

test('completion sends the intended mutation for the selected task', async () => {
  const user = renderTodos([item]);
  const checkbox = screen.getByRole('checkbox', { name: 'Статус задачі: ' + item.title });
  expect(checkbox).not.toBeChecked();
  await user.click(checkbox);
  expect(action).toHaveBeenCalledExactlyOnceWith({
    type: 'complete',
    id: item.id,
    completed: true,
  });
  expect(await screen.findByText('Задачу виконано.')).toBeInTheDocument();
  expect(recordTodoCreated).not.toHaveBeenCalled();
});

test('delete requires confirmation and cancellation sends no mutation', async () => {
  const user = renderTodos([item]);
  const remove = screen.getByRole('button', { name: 'Видалити: ' + item.title });
  await user.click(remove);
  let dialog = screen.getByRole('dialog', { name: 'Видалити задачу?' });
  expect(action).not.toHaveBeenCalled();
  await user.click(within(dialog).getByRole('button', { name: 'Скасувати' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(action).not.toHaveBeenCalled();
  await user.click(remove);
  dialog = screen.getByRole('dialog', { name: 'Видалити задачу?' });
  await user.click(within(dialog).getByRole('button', { name: 'Видалити' }));
  expect(action).toHaveBeenCalledExactlyOnceWith({ type: 'delete', id: item.id });
  expect(await screen.findByText('Задачу видалено.')).toBeInTheDocument();
  expect(recordTodoCreated).not.toHaveBeenCalled();
});

test('missing categories block create and edit but leave complete and delete available', () => {
  renderTodos([item], false);
  expect(screen.getByRole('alert')).toHaveTextContent('Довідник категорій неповний.');
  expect(screen.getByRole('button', { name: 'Додати задачу' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Редагувати: ' + item.title })).toBeDisabled();
  expect(screen.getByRole('checkbox', { name: 'Статус задачі: ' + item.title })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Видалити: ' + item.title })).toBeEnabled();
  expect(action).not.toHaveBeenCalled();
});

test('failed mutation reports error, keeps input and allows retry', async () => {
  action.mockResolvedValueOnce({ ok: false, message: 'Тестова помилка.' });
  const user = renderTodos();
  await user.click(screen.getByRole('button', { name: 'Додати задачу' }));
  const dialog = screen.getByRole('dialog', { name: 'Нова задача' });
  const title = within(dialog).getByRole('textbox', { name: /Назва задачі/ });
  await user.type(title, 'Тестова задача');
  const save = within(dialog).getByRole('button', { name: 'Зберегти' });
  await user.click(save);
  expect(await screen.findByText('Тестова помилка.')).toBeInTheDocument();
  expect(recordTodoCreated).not.toHaveBeenCalled();
  expect(title).toHaveValue('Тестова задача');
  await waitFor(() => expect(save).toBeEnabled());
  expect(action).toHaveBeenCalledTimes(1);
});

test('legacy uncategorized tasks remain readable with the default category', () => {
  renderTodos([{ ...item, categoryCode: null }]);
  expect(screen.getByText(item.title)).toBeInTheDocument();
  expect(screen.getByText('Інше')).toBeInTheDocument();
});

test('editor and delete confirmation focus their intended controls and restore trigger focus', async () => {
  const user = renderTodos([item]);
  const add = screen.getByRole('button', { name: 'Додати задачу' });
  await user.click(add);
  const editor = screen.getByRole('dialog', { name: 'Нова задача' });
  await waitFor(() =>
    expect(within(editor).getByRole('textbox', { name: 'Назва задачі' })).toHaveFocus(),
  );
  await user.keyboard('{Escape}');
  await waitFor(() => expect(editor).not.toBeInTheDocument());
  expect(add).toHaveFocus();

  const remove = screen.getByRole('button', { name: 'Видалити: ' + item.title });
  await user.click(remove);
  const confirm = screen.getByRole('dialog', { name: 'Видалити задачу?' });
  await waitFor(() =>
    expect(within(confirm).getByRole('button', { name: 'Скасувати' })).toHaveFocus(),
  );
  await user.keyboard('{Escape}');
  await waitFor(() => expect(confirm).not.toBeInTheDocument());
  expect(remove).toHaveFocus();
  expect(action).not.toHaveBeenCalled();
});
