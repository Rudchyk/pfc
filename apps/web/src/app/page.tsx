import Alert from '@mui/material/Alert';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { connection } from 'next/server';

import { TodoList } from '@/features/todo/TodoList';
import { listTodos, todoEnabled } from '@/features/todo/database';
import type { TodoItem } from '@/features/todo/types';

export default async function Home() {
  await connection();

  let todos: TodoItem[] | null = null;
  const enabled = todoEnabled();

  if (enabled) {
    try {
      todos = await listTodos();
    } catch {
      // Do not reveal database configuration or driver errors to the browser.
    }
  }

  return (
    <Stack spacing={3}>
      <Typography variant="h3" component="h1">
        Project Foundation Canon
      </Typography>
      <Typography color="text.secondary">Базовий вебзастосунок Next.js та Material UI.</Typography>
      {!enabled ? (
        <Alert severity="info">Модуль TODO доступний у локальному режимі розробки.</Alert>
      ) : todos === null ? (
        <Alert severity="error">
          Не вдалося завантажити задачі. Перевірте налаштування БД і міграції, а потім оновіть
          сторінку.
        </Alert>
      ) : (
        <TodoList todos={todos} />
      )}
    </Stack>
  );
}
