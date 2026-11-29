import { DataTypes, type Model, type Sequelize } from 'sequelize';

type CategoryAttributes = {
  code: string;
  name: string;
  sortOrder: number;
  seedSet: string | null;
  seedVersion: number | null;
};

export function registerTodoCategoryModel(database: Sequelize) {
  return database.define<Model<CategoryAttributes>>(
    'TodoCategory',
    {
      code: { type: DataTypes.STRING(64), primaryKey: true, allowNull: false },
      name: { type: DataTypes.STRING(255), allowNull: false },
      sortOrder: { type: DataTypes.INTEGER, allowNull: false },
      seedSet: { type: DataTypes.STRING(64), allowNull: true },
      seedVersion: { type: DataTypes.INTEGER, allowNull: true },
    },
    { schema: 'public', tableName: 'todo_categories', timestamps: false, underscored: true },
  );
}
