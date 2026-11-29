import pg from 'pg';
import { Sequelize } from 'sequelize';

export function createDatabase(databaseUrl: string | undefined): Sequelize {
  if (!databaseUrl?.trim()) {
    throw new Error('Database URL is required');
  }

  return new Sequelize(databaseUrl, {
    dialect: 'postgres',
    dialectModule: pg,
    logging: false,
  });
}
