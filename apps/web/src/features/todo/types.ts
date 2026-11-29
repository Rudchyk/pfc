export const DEFAULT_TODO_CATEGORY_CODE = 'other';

export type TodoCategory = {
  code: string;
  name: string;
};

export type TodoItem = {
  id: string;
  title: string;
  completed: boolean;
  categoryCode: string | null;
};

export type TodoMutation =
  | { type: 'create'; title: string; categoryCode: string }
  | { type: 'edit'; id: string; title: string; categoryCode: string }
  | { type: 'complete'; id: string; completed: boolean }
  | { type: 'delete'; id: string };

export type TodoResult = { ok: true } | { ok: false; message: string };
