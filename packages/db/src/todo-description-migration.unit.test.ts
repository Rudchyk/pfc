import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DataTypes, type QueryInterface, type Transaction } from 'sequelize';

import { addTodoDescription } from '../migrations/0004-add-todo-description.ts';

test('TODO description migration adds only a nullable text column with the supplied transaction', async () => {
  const transaction = {} as Transaction;
  const calls: unknown[][] = [];
  const context = {
    addColumn: async (...args: unknown[]) => {
      calls.push(args);
    },
  } as unknown as QueryInterface;

  await addTodoDescription.up({ context, transaction });

  assert.deepEqual(calls, [
    [
      { schema: 'public', tableName: 'todos' },
      'description',
      { type: DataTypes.TEXT, allowNull: true },
      { transaction },
    ],
  ]);
  assert.equal((calls[0][3] as { transaction: Transaction }).transaction, transaction);
});
