import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { QueryInterface, Transaction } from 'sequelize';

import { baseline } from '../migrations/0001-baseline.ts';
import { createTodos } from '../migrations/0002-create-todos.ts';
import { createTodoCategories } from '../migrations/0003-create-todo-categories.ts';
import { addTodoDescription } from '../migrations/0004-add-todo-description.ts';
import { DatabaseOperationError } from './target.ts';

type RegistryEntry = {
  name: string;
  sha256: string;
};

export type MigrationMode = 'legacy' | 'transactional';

export type RegisteredMigration = RegistryEntry &
  (
    | {
        mode: 'legacy';
        up: (params: { context: QueryInterface }) => Promise<void>;
      }
    | {
        mode: 'transactional';
        up: (params: { context: QueryInterface; transaction: Transaction }) => Promise<void>;
      }
  );

// Append new entries only. Digests of released migrations are immutable.
const registry: readonly RegisteredMigration[] = [
  {
    ...baseline,
    mode: 'legacy',
    sha256: '4fe7c65a8a3eb3301090a7422fbe91b73524e0d155a9d67a7a2bc7b0659845f0',
  },
  {
    ...createTodos,
    mode: 'legacy',
    sha256: 'cae7d9b32400c225bc96b5c3f0b9ef8177b6d67615d7b10e85d0fd40b27becb9',
  },
  {
    ...createTodoCategories,
    mode: 'legacy',
    sha256: '61e591b4876be95267c5dd47dabd10be1c945e6d1ad87cf4440e3a9cd8a75bd3',
  },
  {
    ...addTodoDescription,
    mode: 'transactional',
    sha256: 'ed8659946fb63c6abbe92bac8a1fd2e434ae9236c1dc12e89b13959f20d573ce',
  },
];

export function migrationDigest(source: string): string {
  // Git may check out LF files as CRLF on Windows. Normalize only line endings.
  return createHash('sha256').update(source.replace(/\r\n/g, '\n'), 'utf8').digest('hex');
}

export function validateMigrationRegistry(
  entries: readonly RegistryEntry[],
  files: ReadonlyMap<string, string>,
): void {
  if (!entries.length) throw new DatabaseOperationError('Empty migration registry.');

  const names = new Set<string>();
  const ids = new Set<number>();
  for (const [index, entry] of entries.entries()) {
    const match = /^(\d{4})-[a-z0-9]+(?:-[a-z0-9]+)*$/.exec(entry.name);
    if (!match || match[0] !== entry.name) {
      throw new DatabaseOperationError('Invalid migration name: ' + entry.name);
    }
    const id = Number(match[1]);
    if (names.has(entry.name) || ids.has(id)) {
      throw new DatabaseOperationError('Duplicate migration identifier: ' + entry.name);
    }
    if (id !== index + 1) {
      throw new DatabaseOperationError('Migration sequence must be contiguous: ' + entry.name);
    }
    names.add(entry.name);
    ids.add(id);

    const file = entry.name + '.ts';
    const source = files.get(file);
    if (source === undefined) {
      throw new DatabaseOperationError('Missing migration file: ' + file);
    }
    if (!/^[a-f0-9]{64}$/.test(entry.sha256) || migrationDigest(source) !== entry.sha256) {
      throw new DatabaseOperationError('Migration checksum mismatch: ' + entry.name);
    }
  }

  for (const file of files.keys()) {
    if (!file.endsWith('.ts') || !names.has(file.slice(0, -3))) {
      throw new DatabaseOperationError('Unregistered migration file: ' + file);
    }
  }
}

export function getVerifiedMigrations() {
  const directory = fileURLToPath(new URL('../migrations/', import.meta.url));
  const files = new Map<string, string>();
  try {
    for (const file of readdirSync(directory, { withFileTypes: true })) {
      if (!file.isFile()) {
        throw new DatabaseOperationError('Migration directory must contain only regular files.');
      }
      files.set(file.name, readFileSync(join(directory, file.name), 'utf8'));
    }
  } catch (error) {
    if (error instanceof DatabaseOperationError) throw error;
    throw new DatabaseOperationError('Could not read migration source files.');
  }
  validateMigrationRegistry(registry, files);
  for (const [index, migration] of registry.entries()) {
    if (migration.mode !== (index < 3 ? 'legacy' : 'transactional')) {
      throw new DatabaseOperationError('Unexpected migration execution mode: ' + migration.name);
    }
  }
  return registry;
}
