import { DataTypes, type Model, type Optional, type Sequelize } from 'sequelize';

type TodoAttributes = {
  id: string;
  title: string;
  completed: boolean;
  categoryCode: string | null;
  createdAt: Date;
  updatedAt: Date;
};

type TodoCreationAttributes = Optional<
  TodoAttributes,
  'completed' | 'categoryCode' | 'createdAt' | 'updatedAt'
>;

export function registerTodoModel(database: Sequelize) {
  return database.define<Model<TodoAttributes, TodoCreationAttributes>>(
    'Todo',
    {
      id: { type: DataTypes.UUID, primaryKey: true, allowNull: false },
      title: { type: DataTypes.STRING(255), allowNull: false },
      completed: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      categoryCode: { type: DataTypes.STRING(64), allowNull: true },
      createdAt: { type: DataTypes.DATE, allowNull: false },
      updatedAt: { type: DataTypes.DATE, allowNull: false },
    },
    {
      schema: 'public',
      tableName: 'todos',
      timestamps: true,
      underscored: true,
    },
  );
}
