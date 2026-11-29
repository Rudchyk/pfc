'use client';

import AddIcon from '@mui/icons-material/Add';
import DeleteOutlinedIcon from '@mui/icons-material/DeleteOutlined';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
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
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { useRef, useState, type FormEvent } from 'react';

import { useGlobalLoading } from '@/providers/LoadingProvider';
import { useNotifier } from '@/providers/NotificationProvider';

import { mutateTodo } from './actions';
import type { TodoItem, TodoMutation } from './types';

type Editor = { id?: string; title: string };

export function TodoList({ todos }: { todos: TodoItem[] }) {
  const notify = useNotifier();
  const beginLoading = useGlobalLoading();
  const [editor, setEditor] = useState<Editor | null>(null);
  const [deleting, setDeleting] = useState<TodoItem | null>(null);
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  const completed = todos.filter((todo) => todo.completed).length;

  async function run(mutation: TodoMutation, message: string, onSuccess?: () => void) {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    const finish = beginLoading();

    try {
      const result = await mutateTodo(mutation);
      if (!result.ok) {
        notify(result.message, 'error');
        return;
      }
      onSuccess?.();
      notify(message, 'success');
    } catch {
      notify('Не вдалося виконати операцію. Спробуйте ще раз.', 'error');
    } finally {
      active.current = false;
      setBusy(false);
      finish();
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor) return;
    const title = editor.title.trim();
    if (!title || title.length > 255) {
      notify('Введіть назву задачі від 1 до 255 символів.', 'error');
      return;
    }

    const mutation: TodoMutation = editor.id
      ? { type: 'edit', id: editor.id, title }
      : { type: 'create', title };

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
            disabled={busy}
            onClick={() => setEditor({ title: '' })}
          >
            Додати задачу
          </Button>
        </Stack>
        <Divider />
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
                <Typography
                  sx={{
                    flex: 1,
                    minWidth: 0,
                    overflowWrap: 'anywhere',
                    textDecoration: todo.completed ? 'line-through' : 'none',
                    color: todo.completed ? 'text.secondary' : 'text.primary',
                  }}
                >
                  {todo.title}
                </Typography>
                <IconButton
                  aria-label={'Редагувати: ' + todo.title}
                  disabled={busy}
                  onClick={() => setEditor({ id: todo.id, title: todo.title })}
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
      >
        <Box component="form" onSubmit={save}>
          <DialogTitle id="todo-editor-title">
            {editor?.id ? 'Редагувати задачу' : 'Нова задача'}
          </DialogTitle>
          <DialogContent>
            <TextField
              autoFocus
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
          </DialogContent>
          <DialogActions>
            <Button disabled={busy} onClick={() => setEditor(null)}>
              Скасувати
            </Button>
            <Button type="submit" variant="contained" disabled={busy || !editor?.title.trim()}>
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
      >
        <DialogTitle id="todo-delete-title">Видалити задачу?</DialogTitle>
        <DialogContent>
          <Typography id="todo-delete-description" sx={{ overflowWrap: 'anywhere' }}>
            {deleting?.title}. Цю дію не можна скасувати.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button autoFocus disabled={busy} onClick={() => setDeleting(null)}>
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
