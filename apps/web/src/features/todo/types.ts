export type TodoItem = {
  id: string;
  title: string;
  completed: boolean;
};

export type TodoMutation =
  | { type: 'create'; title: string }
  | { type: 'edit'; id: string; title: string }
  | { type: 'complete'; id: string; completed: boolean }
  | { type: 'delete'; id: string };

export type TodoResult = { ok: true } | { ok: false; message: string };
