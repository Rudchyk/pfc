import { DataTypes, type QueryInterface } from 'sequelize';

const table = { schema: 'public', tableName: 'todos' };

export const createTodos = {
  name: '0002-create-todos',
  up: async ({ context }: { context: QueryInterface }) => {
    await context.sequelize.transaction(async (transaction) => {
      await context.createTable(
        table,
        {
          id: { type: DataTypes.UUID, primaryKey: true, allowNull: false },
          title: { type: DataTypes.STRING(255), allowNull: false },
          completed: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
          created_at: { type: DataTypes.DATE, allowNull: false },
          updated_at: { type: DataTypes.DATE, allowNull: false },
        },
        { transaction },
      );
    });
  },
  down: async ({ context }: { context: QueryInterface }) => {
    await context.sequelize.transaction(async (transaction) => {
      await context.dropTable(table, { transaction });
    });
  },
};
