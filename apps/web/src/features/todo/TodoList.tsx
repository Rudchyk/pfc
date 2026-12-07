'use client';

import AddIcon from '@mui/icons-material/Add';
import DeleteOutlinedIcon from '@mui/icons-material/DeleteOutlined';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import Divider from '@mui/material/Divider';
import IconButton from '@mui/material/IconButton';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import MenuItem from '@mui/material/MenuItem';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { useRef, useState, type FormEvent } from 'react';

import { recordTodoCreated } from '@/features/analytics/events';
import { useGlobalLoading } from '@/providers/LoadingProvider';
import { useNotifier } from '@/providers/NotificationProvider';

import { mutateTodo } from './actions';
import {
  DEFAULT_TODO_CATEGORY_CODE,
  type TodoCategory,
  type TodoItem,
  type TodoMutation,
} from './types';

type Editor = { id?: string; title: string; categoryCode: string };

export function TodoList({
  todos,
  categories,
  categoriesAvailable,
}: {
  todos: TodoItem[];
  categories: TodoCategory[];
  categoriesAvailable: boolean;
}) {
  const notify = useNotifier();
  const beginLoading = useGlobalLoading();
  const [editor, setEditor] = useState<Editor | null>(null);
  const [deleting, setDeleting] = useState<TodoItem | null>(null);
  const [busy, setBusy] = useState(false);
  const activeRef = useRef(false);
  const titleRef = useRef<HTMLInputElement>(null);
  const cancelDeleteRef = useRef<HTMLButtonElement>(null);
  const completed = todos.filter((todo) => todo.completed).length;
  const categoryNames = new Map(categories.map((category) => [category.code, category.name]));

  async function run(mutation: TodoMutation, message: string, onSuccess?: () => void) {
    if (activeRef.current) return;
    activeRef.current = true;
    setBusy(true);
    const finish = beginLoading();

    try {
      const result = await mutateTodo(mutation);
      if (!result.ok) {
        notify(result.message, 'error');
        return;
      }
      if (mutation.type === 'create') recordTodoCreated();
      onSuccess?.();
      notify(message, 'success');
    } catch {
      notify('Не вдалося виконати операцію. Спробуйте ще раз.', 'error');
    } finally {
      activeRef.current = false;
      setBusy(false);
      finish();
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || !categoriesAvailable) return;
    const title = editor.title.trim();
    if (!title || title.length > 255) {
      notify('Введіть назву задачі від 1 до 255 символів.', 'error');
      return;
    }

    const categoryCode = editor.categoryCode;
    if (!categoryNames.has(categoryCode)) {
      notify('Оберіть категорію задачі.', 'error');
      return;
    }

    const mutation: TodoMutation = editor.id
      ? { type: 'edit', id: editor.id, title, categoryCode }
      : { type: 'create', title, categoryCode };

    void run(mutation, editor.id ? 'Задачу оновлено.' : 'Задачу створено.', () => setEditor(null));
  }

  return (
    <Paper variant="outlined" sx={{ p: { xs: 2, sm: 3 } }}>
      <Stack spacing={2}>
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          spacing={2}
          sx={{ justifyContent: 'space-between' }}
        >
          <Box>
            <Typography variant="h5" component="h2">
              Мої задачі
            </Typography>
            <Typography color="text.secondary">
              Виконано {completed} із {todos.length}
            </Typography>
          </Box>
          <Button
            variant="contained"
            startIcon={<AddIcon />}
            disabled={busy || !categoriesAvailable}
            onClick={() => setEditor({ title: '', categoryCode: DEFAULT_TODO_CATEGORY_CODE })}
          >
            Додати задачу
          </Button>
        </Stack>
        <Divider />
        {!categoriesAvailable && (
          <Alert severity="warning">
            Довідник категорій неповний. Застосуйте сід todo-categories та оновіть сторінку.
            Створення та редагування задач тимчасово недоступні.
          </Alert>
        )}
        {todos.length === 0 ? (
          <Typography color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>
            Задач поки немає. Додайте першу.
          </Typography>
        ) : (
          <List disablePadding aria-label="Список задач">
            {todos.map((todo, index) => (
              <ListItem
                key={todo.id}
                disableGutters
                divider={index < todos.length - 1}
                sx={{ gap: 1 }}
              >
                <Checkbox
                  checked={todo.completed}
                  disabled={busy}
                  slotProps={{ input: { 'aria-label': 'Статус задачі: ' + todo.title } }}
                  onChange={(_, checked) => {
                    void run(
                      { type: 'complete', id: todo.id, completed: checked },
                      checked ? 'Задачу виконано.' : 'Задачу відновлено.',
                    );
                  }}
                />
                <Box sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
                  <Typography
                    sx={{
                      textDecoration: todo.completed ? 'line-through' : 'none',
                      color: todo.completed ? 'text.secondary' : 'text.primary',
                    }}
                  >
                    {todo.title}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    {categoryNames.get(todo.categoryCode ?? DEFAULT_TODO_CATEGORY_CODE) ??
                      (todo.categoryCode === null ? 'Інше' : 'Невідома категорія')}
                  </Typography>
                </Box>
                <IconButton
                  aria-label={'Редагувати: ' + todo.title}
                  disabled={busy || !categoriesAvailable}
                  onClick={() =>
                    setEditor({
                      id: todo.id,
                      title: todo.title,
                      categoryCode: todo.categoryCode ?? DEFAULT_TODO_CATEGORY_CODE,
                    })
                  }
                >
                  <EditOutlinedIcon />
                </IconButton>
                <IconButton
                  aria-label={'Видалити: ' + todo.title}
                  disabled={busy}
                  color="error"
                  onClick={() => setDeleting(todo)}
                >
                  <DeleteOutlinedIcon />
                </IconButton>
              </ListItem>
            ))}
          </List>
        )}
      </Stack>

      <Dialog
        open={editor !== null}
        onClose={() => {
          if (!busy) setEditor(null);
        }}
        fullWidth
        maxWidth="xs"
        aria-labelledby="todo-editor-title"
        slotProps={{ transition: { onEnter: () => titleRef.current?.focus() } }}
      >
        <Box component="form" onSubmit={save}>
          <DialogTitle id="todo-editor-title">
            {editor?.id ? 'Редагувати задачу' : 'Нова задача'}
          </DialogTitle>
          <DialogContent>
            <TextField
              inputRef={titleRef}
              fullWidth
              required
              margin="dense"
              label="Назва задачі"
              value={editor?.title ?? ''}
              disabled={busy}
              slotProps={{ htmlInput: { maxLength: 255 } }}
              onChange={(event) => {
                const title = event.target.value;
                setEditor((current) => (current ? { ...current, title } : null));
              }}
            />
            <TextField
              select
              fullWidth
              required
              margin="dense"
              label="Категорія"
              value={editor?.categoryCode ?? ''}
              disabled={busy || !categoriesAvailable}
              onChange={(event) => {
                const categoryCode = event.target.value;
                setEditor((current) => (current ? { ...current, categoryCode } : null));
              }}
            >
              {categories.map((category) => (
                <MenuItem key={category.code} value={category.code}>
                  {category.name}
                </MenuItem>
              ))}
            </TextField>
          </DialogContent>
          <DialogActions>
            <Button disabled={busy} onClick={() => setEditor(null)}>
              Скасувати
            </Button>
            <Button
              type="submit"
              variant="contained"
              disabled={
                busy ||
                !categoriesAvailable ||
                !editor?.title.trim() ||
                !categoryNames.has(editor?.categoryCode ?? '')
              }
            >
              Зберегти
            </Button>
          </DialogActions>
        </Box>
      </Dialog>

      <Dialog
        open={deleting !== null}
        onClose={() => {
          if (!busy) setDeleting(null);
        }}
        fullWidth
        maxWidth="xs"
        aria-labelledby="todo-delete-title"
        aria-describedby="todo-delete-description"
        slotProps={{ transition: { onEnter: () => cancelDeleteRef.current?.focus() } }}
      >
        <DialogTitle id="todo-delete-title">Видалити задачу?</DialogTitle>
        <DialogContent>
          <Typography id="todo-delete-description" sx={{ overflowWrap: 'anywhere' }}>
            {deleting?.title}. Цю дію не можна скасувати.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button ref={cancelDeleteRef} disabled={busy} onClick={() => setDeleting(null)}>
            Скасувати
          </Button>
          <Button
            disabled={busy}
            color="error"
            variant="contained"
            onClick={() => {
              if (deleting) {
                void run({ type: 'delete', id: deleting.id }, 'Задачу видалено.', () =>
                  setDeleting(null),
                );
              }
            }}
          >
            Видалити
          </Button>
        </DialogActions>
      </Dialog>
    </Paper>
  );
}
