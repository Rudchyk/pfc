import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';

import { QueryTypes, type Sequelize } from 'sequelize';

import { todoCategories } from '../seeds/reference/todo-categories.ts';
import { runContentImport } from './content-import.ts';
import { validateContentPackage, type ContentTodo } from './content-package.ts';
import { assertIntegrationBaseline, resolveIntegrationTarget } from './integration-target.ts';
import { migrationStatus } from './migrations.ts';
import { registerTodoCategoryModel } from './models/todo-category.ts';
import { registerTodoModel } from './models/todo.ts';
import { withVerifiedDatabase } from './operations.ts';
import { runSeed } from './seeds.ts';
import { DatabaseOperationError } from './target.ts';

async function baseline(database: Sequelize) {
  const status = await migrationStatus(database);
  const counts = await database.query<{ todos: string; categories: string }>(
    'SELECT (SELECT COUNT(*)::text FROM public.todos) AS todos, (SELECT COUNT(*)::text FROM public.todo_categories) AS categories',
    { type: QueryTypes.SELECT },
  );
  assertIntegrationBaseline(status, counts[0]);
  return status;
}

function safeError(error: unknown): Error {
  if (error instanceof DatabaseOperationError || error instanceof assert.AssertionError) {
    return error;
  }
  return new Error(
    'Integration operation failed; inspect local PostgreSQL and the named scenario.',
  );
}

async function expectPgFailure(operation: () => Promise<unknown>, code: string) {
  let actual: unknown;
  try {
    await operation();
  } catch (error) {
    actual = (error as { parent?: { code?: string } } | null)?.parent?.code;
  }
  assert.equal(actual, code, 'Expected PostgreSQL constraint error');
}

async function expectSeedRefusal(operation: () => Promise<unknown>) {
  let refused = false;
  try {
    await operation();
  } catch (error) {
    refused = error instanceof DatabaseOperationError;
  }
  assert.equal(refused, true, 'Expected seed workflow refusal');
}

function changed(result: Awaited<ReturnType<typeof runSeed>>) {
  assert.ok('changed' in result, 'Expected seed write report');
  return result.changed;
}

test('PostgreSQL integration', async (t) => {
  try {
    const target = resolveIntegrationTarget(process.argv.slice(2), process.env);
    await withVerifiedDatabase(target, async (database) => {
      // A separate pooled connection holds the transaction-scoped advisory lock.
      // This serializes cooperating integration runners, not arbitrary external writers.
      await database.transaction(async (lock) => {
        const rows = await database.query<{ acquired: boolean }>(
          'SELECT pg_try_advisory_xact_lock(741319, 13) AS acquired',
          { type: QueryTypes.SELECT, transaction: lock },
        );
        if (rows[0]?.acquired !== true) {
          throw new DatabaseOperationError(
            'Another integration runner holds the test database lock.',
          );
        }

        const original = await baseline(database);
        const todos = registerTodoModel(database);
        const categories = registerTodoCategoryModel(database);

        async function verifyBaseline() {
          assert.deepEqual(
            await baseline(database),
            original,
            'Migration ledger must be unchanged',
          );
        }

        async function scenario(
          name: string,
          body: (fixture: {
            id: () => string;
            seed: () => Promise<void>;
            manualCategory: () => Promise<void>;
          }) => Promise<void>,
        ) {
          await verifyBaseline();
          let cleanupFailed = false;
          await t.test(name, async () => {
            const ids: string[] = [];
            let usedSeeds = false;
            let usedManualCategory = false;
            const id = () => {
              const value = randomUUID();
              ids.push(value);
              return value;
            };
            const seed = async () => {
              usedSeeds = true;
              await runSeed(database, todoCategories, 'apply');
            };
            const manualCategory = async () => {
              usedManualCategory = true;
              await categories.create({
                code: 'electronics',
                name: 'Integration manual category',
                sortOrder: 1,
                seedSet: null,
                seedVersion: null,
              });
            };
            let scenarioError: Error | undefined;
            let cleanupError: Error | undefined;
            try {
              await body({ id, seed, manualCategory });
            } catch (error) {
              scenarioError = safeError(error);
            } finally {
              // Delete only allocated synthetic identities; never truncate or reset.
              // Owned seed rows are removed by the actual seed service.
              try {
                if (ids.length) await todos.destroy({ where: { id: ids } });
                if (usedManualCategory) {
                  await categories.destroy({
                    where: {
                      code: 'electronics',
                      name: 'Integration manual category',
                      sortOrder: 1,
                      seedSet: null,
                      seedVersion: null,
                    },
                  });
                }
                if (usedSeeds) await runSeed(database, todoCategories, 'remove');
                await verifyBaseline();
              } catch {
                cleanupFailed = true;
                cleanupError = new Error(
                  'Integration cleanup failed; stop and inspect the test database.',
                );
              }
            }
            if (scenarioError && cleanupError) {
              throw new AggregateError(
                [scenarioError, cleanupError],
                'Scenario and cleanup failed.',
              );
            }
            if (cleanupError) throw cleanupError;
            if (scenarioError) throw scenarioError;
          });
          // Node subtest failures do not necessarily reject t.test(). Refuse to
          // start another case if cleanup left anything behind.
          if (cleanupFailed) {
            throw new DatabaseOperationError('Integration cleanup failed; further cases refused.');
          }
          await verifyBaseline();
        }

        await scenario(
          'TODO model creates, reads, edits, completes and deletes',
          async ({ id, seed }) => {
            await seed();
            const key = id();
            await todos.create({ id: key, title: 'Integration TODO', categoryCode: 'electronics' });
            const row = await todos.findByPk(key);
            assert.ok(row);
            assert.equal(row.get('completed'), false);
            assert.equal(row.get('categoryCode'), 'electronics');
            assert.ok(row.get('createdAt') instanceof Date);
            assert.equal(
              (
                await todos.update(
                  { title: 'Edited TODO', categoryCode: 'other' },
                  { where: { id: key } },
                )
              )[0],
              1,
            );
            assert.equal((await todos.update({ completed: true }, { where: { id: key } }))[0], 1);
            const updated = await todos.findByPk(key);
            assert.equal(updated?.get('title'), 'Edited TODO');
            assert.equal(updated?.get('categoryCode'), 'other');
            assert.equal(updated?.get('completed'), true);
            assert.equal(await todos.destroy({ where: { id: key } }), 1);
            assert.equal(await todos.findByPk(key), null);
          },
        );

        await scenario(
          'PostgreSQL enforces uniqueness, foreign keys, nullability and length',
          async ({ id, seed }) => {
            await seed();
            const key = id();
            await todos.create({ id: key, title: 'Constraint fixture', categoryCode: 'other' });
            await expectPgFailure(
              () => todos.create({ id: key, title: 'Duplicate', categoryCode: 'other' }),
              '23505',
            );
            await expectPgFailure(
              () =>
                todos.create({
                  id: id(),
                  title: 'Unknown category',
                  categoryCode: 'integration-missing',
                }),
              '23503',
            );
            await expectPgFailure(
              () =>
                database.query(
                  'INSERT INTO public.todos (id, title, completed, created_at, updated_at) VALUES (:id, NULL, false, NOW(), NOW())',
                  { replacements: { id: id() } },
                ),
              '23502',
            );
            await expectPgFailure(
              () => todos.create({ id: id(), title: 'x'.repeat(256), categoryCode: 'other' }),
              '22001',
            );
            await expectPgFailure(() => categories.destroy({ where: { code: 'other' } }), '23503');
            assert.equal(await todos.count(), 1);
          },
        );

        await scenario('explicit transaction rollback leaves no inserted TODO', async ({ id }) => {
          const key = id();
          const sentinel = new Error('Intentional integration rollback');
          let rolledBack = false;
          try {
            await database.transaction(async (transaction) => {
              await todos.create({ id: key, title: 'Rollback fixture' }, { transaction });
              assert.ok(await todos.findByPk(key, { transaction }));
              throw sentinel;
            });
          } catch (error) {
            if (error !== sentinel) throw error;
            rolledBack = true;
          }
          assert.equal(rolledBack, true);
          assert.equal(await todos.findByPk(key), null);
        });

        await scenario(
          'reference seed plan, apply, repeat and remove are consistent',
          async ({ seed }) => {
            const before = await runSeed(database, todoCategories, 'plan');
            assert.ok(
              before.items.every((item) => item.apply === 'insert' && item.remove === 'absent'),
            );
            await seed();
            assert.equal(await categories.count(), todoCategories.rows.length);
            assert.equal(changed(await runSeed(database, todoCategories, 'apply')), 0);
            const applied = await runSeed(database, todoCategories, 'plan');
            assert.ok(applied.items.every((item) => item.apply === 'unchanged'));
            assert.equal(
              changed(await runSeed(database, todoCategories, 'remove')),
              todoCategories.rows.length,
            );
            assert.equal(changed(await runSeed(database, todoCategories, 'remove')), 0);
            assert.equal(await categories.count(), 0);
          },
        );

        await scenario(
          'manual seed conflicts and referenced categories are protected',
          async ({ id, seed, manualCategory }) => {
            await manualCategory();
            const plan = await runSeed(database, todoCategories, 'plan');
            assert.equal(plan.items.find((item) => item.code === 'electronics')?.apply, 'conflict');
            await expectSeedRefusal(() => runSeed(database, todoCategories, 'apply'));
            assert.equal(await categories.count(), 1);
            assert.equal(
              (await categories.findByPk('electronics'))?.get('name'),
              'Integration manual category',
            );
            await categories.destroy({
              where: { code: 'electronics', name: 'Integration manual category', seedSet: null },
            });
            await seed();
            const key = id();
            await todos.create({ id: key, title: 'Referenced fixture', categoryCode: 'other' });
            await expectSeedRefusal(() => runSeed(database, todoCategories, 'remove'));
            assert.equal(await categories.count(), todoCategories.rows.length);
            assert.ok(await todos.findByPk(key));
          },
        );

        const manifest = { id: 'integration-fixture', schemaVersion: 1, type: 'todos' };
        const contentRow = (id: string, title: string): ContentTodo => ({
          id,
          title,
          categoryCode: 'other',
          completed: false,
        });

        await scenario(
          'content import refuses missing reference categories without writes',
          async ({ id }) => {
            const content = validateContentPackage(manifest, [
              contentRow(id(), 'Missing reference fixture'),
            ]);
            const result = await runContentImport(database, content, 'apply');
            assert.equal(result.blocked, true);
            assert.equal(result.changed, 0);
            assert.ok(result.missingReferenceCodes.length > 0);
            assert.equal(await todos.count(), 0);
          },
        );

        await scenario(
          'content import inserts, repeats and blocks mixed conflicts while preserving manual rows',
          async ({ id, seed }) => {
            await seed();
            const first = contentRow(id(), 'First import fixture');
            const second = contentRow(id(), 'Second import fixture');
            const manual = id();
            await todos.create({
              id: manual,
              title: 'Unrelated manual fixture',
              categoryCode: 'other',
            });
            const content = validateContentPackage(manifest, [first, second]);
            const plan = await runContentImport(database, content, 'plan');
            assert.equal(plan.counts.insert, 2);
            assert.equal(plan.changed, 0);
            assert.equal(await todos.count(), 1);
            const applied = await runContentImport(database, content, 'apply');
            assert.equal(applied.changed, 2);
            assert.ok('verifiedUnchanged' in applied && applied.verifiedUnchanged === 2);
            const repeated = await runContentImport(database, content, 'apply');
            assert.equal(repeated.changed, 0);
            assert.equal(repeated.counts.unchanged, 2);

            await todos.update({ title: 'Manually edited import' }, { where: { id: first.id } });
            const extra = contentRow(id(), 'Blocked insert fixture');
            const mixed = validateContentPackage(manifest, [extra, first, second]);
            const blocked = await runContentImport(database, mixed, 'apply');
            assert.equal(blocked.blocked, true);
            assert.equal(blocked.counts.conflict, 1);
            assert.equal(blocked.counts.insert, 1);
            assert.equal(blocked.changed, 0);
            assert.equal(await todos.findByPk(extra.id), null);
            assert.equal((await todos.findByPk(first.id))?.get('title'), 'Manually edited import');
            assert.equal((await todos.findByPk(manual))?.get('title'), 'Unrelated manual fixture');
            assert.equal(await todos.count(), 3);
          },
        );

        await scenario(
          'content import rolls back a successful first insert when a later SQL insert fails',
          async ({ id, seed }) => {
            await seed();
            const first = contentRow(id(), 'Rollback first fixture');
            const second = contentRow(id(), 'Rollback second fixture');
            const content = validateContentPackage(manifest, [first, second]);
            // Fault injection below the public validator: force the second INSERT
            // to violate the existing PostgreSQL VARCHAR(255) constraint.
            // No trigger, DDL, production service modification or query mock.
            content.rows[1].title = 'x'.repeat(256);
            const plan = await runContentImport(database, content, 'plan');
            assert.equal(plan.blocked, false);
            assert.equal(plan.counts.insert, 2);
            await expectPgFailure(() => runContentImport(database, content, 'apply'), '22001');
            assert.equal(await todos.findByPk(first.id), null);
            assert.equal(await todos.findByPk(second.id), null);
            assert.equal(await todos.count(), 0);
          },
        );

        await verifyBaseline();
        console.log('[PASS] integration baseline restored: ' + target.name);
      });
    });
  } catch (error) {
    throw safeError(error);
  }
});
