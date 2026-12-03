import { DataTypes, type QueryInterface, type Transaction } from 'sequelize';

export const addTodoDescription = {
  name: '0004-add-todo-description',
  up: async ({ context, transaction }: { context: QueryInterface; transaction: Transaction }) => {
    await context.addColumn(
      { schema: 'public', tableName: 'todos' },
      'description',
      { type: DataTypes.TEXT, allowNull: true },
      { transaction },
    );
  },
};
