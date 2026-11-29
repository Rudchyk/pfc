import { DataTypes, type QueryInterface } from 'sequelize';

const categories = { schema: 'public', tableName: 'todo_categories' };
const todos = { schema: 'public', tableName: 'todos' };

export const createTodoCategories = {
  name: '0003-create-todo-categories',
  up: async ({ context }: { context: QueryInterface }) => {
    await context.sequelize.transaction(async (transaction) => {
      await context.createTable(
        categories,
        {
          code: { type: DataTypes.STRING(64), primaryKey: true, allowNull: false },
          name: { type: DataTypes.STRING(255), allowNull: false },
          sort_order: { type: DataTypes.INTEGER, allowNull: false },
          seed_set: { type: DataTypes.STRING(64), allowNull: true },
          seed_version: { type: DataTypes.INTEGER, allowNull: true },
        },
        { transaction },
      );
      await context.addColumn(
        todos,
        'category_code',
        {
          type: DataTypes.STRING(64),
          allowNull: true,
          references: { model: categories, key: 'code' },
          onDelete: 'RESTRICT',
          onUpdate: 'RESTRICT',
        },
        { transaction },
      );
      await context.addIndex(todos, ['category_code'], {
        name: 'todos_category_code_idx',
        transaction,
      });
    });
  },
  down: async ({ context }: { context: QueryInterface }) => {
    await context.sequelize.transaction(async (transaction) => {
      await context.removeColumn(todos, 'category_code', { transaction });
      await context.dropTable(categories, { transaction });
    });
  },
};
