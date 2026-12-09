import { readFile, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { DatabaseOperationError } from './target.ts';

export type ContentTodo = {
  id: string;
  title: string;
  categoryCode: string;
  completed: boolean;
};

export type ContentPackage = {
  manifest: { id: string; schemaVersion: 1; type: 'todos' };
  rows: ContentTodo[];
};

type ContentInvocation =
  | { command: 'validate'; packagePath: string }
  | { command: 'plan' | 'apply'; packagePath: string; db: string };

export function parseContentInvocation(argv: string[]): ContentInvocation {
  const { values, positionals, tokens } = parseArgs({
    args: argv,
    options: {
      package: { type: 'string' },
      db: { type: 'string' },
      confirm: { type: 'string' },
    },
    strict: true,
    allowPositionals: true,
    tokens: true,
  });
  const options = tokens.filter((token) => token.kind === 'option').map((token) => token.name);
  if (new Set(options).size !== options.length || positionals.length !== 1) {
    throw new DatabaseOperationError('Expected one content command and unique options.');
  }
  const [command] = positionals;
  const packagePath = values.package;
  if (!packagePath?.trim()) throw new DatabaseOperationError('Explicit --package is required.');
  if (command === 'validate') {
    if (values.db !== undefined || values.confirm !== undefined) {
      throw new DatabaseOperationError('Validation accepts only --package.');
    }
    return { command, packagePath };
  }
  if (command !== 'plan' && command !== 'apply') {
    throw new DatabaseOperationError('Expected validate, plan or apply.');
  }
  if (!values.db) throw new DatabaseOperationError('Explicit allowed --db is required.');
  if (command === 'plan' ? values.confirm !== undefined : values.confirm !== values.db) {
    throw new DatabaseOperationError('Plan is read-only; apply requires --confirm matching --db.');
  }
  return { command, packagePath, db: values.db };
}

function exactObject(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

function validCode(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 64 &&
    value.trim() === value &&
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
  );
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function validateContentPackage(manifest: unknown, data: unknown): ContentPackage {
  if (
    !exactObject(manifest, ['id', 'schemaVersion', 'type']) ||
    !validCode(manifest.id) ||
    manifest.schemaVersion !== 1 ||
    manifest.type !== 'todos'
  ) {
    throw new DatabaseOperationError('Invalid or unsupported content manifest.');
  }
  if (!Array.isArray(data) || data.length === 0) {
    throw new DatabaseOperationError('Content data must be a nonempty array.');
  }
  const ids = new Set<string>();
  const rows = data.map((value: unknown, index): ContentTodo => {
    if (
      !exactObject(value, ['id', 'title', 'categoryCode', 'completed']) ||
      typeof value.id !== 'string' ||
      value.id.length !== 36 ||
      !uuid.test(value.id) ||
      typeof value.title !== 'string' ||
      !value.title.trim() ||
      value.title.trim().length > 255 ||
      value.title.includes('\0') ||
      !validCode(value.categoryCode) ||
      typeof value.completed !== 'boolean'
    ) {
      throw new DatabaseOperationError('Invalid TODO content row ' + (index + 1) + '.');
    }
    const id = value.id.toLowerCase();
    if (ids.has(id)) {
      throw new DatabaseOperationError(
        'Duplicate TODO identity at content row ' + (index + 1) + '.',
      );
    }
    ids.add(id);
    return {
      id,
      title: value.title.trim(),
      categoryCode: value.categoryCode,
      completed: value.completed,
    };
  });
  return { manifest: { id: manifest.id, schemaVersion: 1, type: 'todos' }, rows };
}

function inside(parent: string, child: string): boolean {
  const path = relative(parent, child);
  return path !== '' && path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path);
}

export async function loadContentPackage(
  packagePath: string,
  contentRoot = fileURLToPath(new URL('../content/', import.meta.url)),
): Promise<ContentPackage> {
  let manifest: unknown;
  let data: unknown;
  try {
    const root = await realpath(contentRoot);
    const directory = await realpath(resolve(packagePath));
    if (!inside(root, directory)) throw new Error();
    const manifestPath = await realpath(resolve(directory, 'manifest.json'));
    const dataPath = await realpath(resolve(directory, 'data.json'));
    if (!inside(directory, manifestPath) || !inside(directory, dataPath)) throw new Error();
    manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as unknown;
    data = JSON.parse(await readFile(dataPath, 'utf8')) as unknown;
  } catch {
    throw new DatabaseOperationError(
      'Cannot read content package JSON files inside the approved content root.',
    );
  }
  return validateContentPackage(manifest, data);
}
