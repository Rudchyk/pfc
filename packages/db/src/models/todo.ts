import { DataTypes, type Model, type Optional, type Sequelize } from 'sequelize';

type TodoAttributes = {
  id: string;
  title: string;
  description: string | null;
  completed: boolean;
  categoryCode: string | null;
  createdAt: Date;
  updatedAt: Date;
};

type TodoCreationAttributes = Optional<
  TodoAttributes,
  'completed' | 'categoryCode' | 'description' | 'createdAt' | 'updatedAt'
>;

export function registerTodoModel(database: Sequelize) {
  return database.define<Model<TodoAttributes, TodoCreationAttributes>>(
    'Todo',
    {
      id: { type: DataTypes.UUID, primaryKey: true, allowNull: false },
      title: { type: DataTypes.STRING(255), allowNull: false },
      description: { type: DataTypes.TEXT, allowNull: true },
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
