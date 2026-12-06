// A fixed, data-free application event. No task fields or identifiers leave the TODO module.
export const TODO_CREATED_EVENT = 'pfc:todo-created';

export function recordTodoCreated() {
  window.dispatchEvent(new Event(TODO_CREATED_EVENT));
}
