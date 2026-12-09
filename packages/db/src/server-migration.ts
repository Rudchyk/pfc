import { createHash } from 'node:crypto';
import { QueryTypes, type Sequelize } from 'sequelize';
import { isPristineInitialDatabase } from './initial-migration.ts';
import { migrationStatus } from './migrations.ts';
import { getVerifiedMigrations } from './migration-registry.ts';
import {
  assertIdentity,
  DatabaseOperationError,
  type DatabaseIdentity,
  type DatabaseTarget,
} from './target.ts';
import { serverDatabase } from './server-target.ts';

export type ServerPlanContext = {
  host: string;
  environment: string;
  revision: string;
  release: string;
  backupDirectory: string;
};
type ServerIdentity = DatabaseIdentity & { oid: string; serverStarted: string; permitted: boolean };

export async function serverPlan(
  database: Sequelize,
  target: DatabaseTarget,
  context: ServerPlanContext,
) {
  const rows = await database.query<ServerIdentity>(
    `SELECT current_database() AS database, current_user AS username,
      session_user AS session_username, host(inet_server_addr()) AS address,
      inet_server_port() AS port, d.oid::text AS oid,
      extract(epoch FROM pg_postmaster_start_time())::text AS "serverStarted",
      (d.datdba = r.oid AND r.rolcanlogin AND NOT r.rolsuper
        AND NOT r.rolcreatedb AND NOT r.rolcreaterole AND NOT r.rolreplication AND NOT r.rolbypassrls
        AND NOT EXISTS (SELECT 1 FROM pg_auth_members WHERE member = r.oid)
        AND NOT pg_is_in_recovery()
        AND has_schema_privilege(current_user, 'public', 'CREATE')
      ) AS permitted
      FROM pg_database d CROSS JOIN pg_roles r
      WHERE d.datname = current_database() AND r.rolname = current_user`,
    { type: QueryTypes.SELECT },
  );
  const row = rows[0];
  assertIdentity(target, row);
  if (rows.length !== 1 || !row?.oid || !row.serverStarted || row.permitted !== true)
    throw new DatabaseOperationError(
      'Migration role is not the restricted owner of the target database.',
    );
  const { permitted: _permitted, ...identity } = row;
  void _permitted;
  const status = await migrationStatus(database);
  if (status.unknown.length) throw new DatabaseOperationError('Unknown migration ledger entries.');
  const pristine = status.executed.length === 0 && (await isPristineInitialDatabase(database));
  const registry = getVerifiedMigrations().map(({ name, sha256 }) => ({ name, sha256 }));
  const plan = {
    ...context,
    identity,
    status,
    registry,
    pristine,
    backupRequired: status.pending.length > 0 && !pristine,
  };
  return { ...plan, confirmation: planConfirmation(plan) };
}

export function planConfirmation(plan: object): string {
  return createHash('sha256').update(JSON.stringify(plan)).digest('hex');
}

export function requirePlan(actual: string, approved: string | undefined): void {
  if (!approved || !/^[a-f0-9]{64}$/.test(approved) || actual !== approved)
    throw new DatabaseOperationError(
      'Migration plan changed or is not explicitly confirmed; inspect plan again.',
    );
}

export async function inspectRuntimePrivileges(database: Sequelize, environment: string) {
  const { runtime } = serverDatabase(environment);
  const rows = await database.query<{ permitted: boolean }>(
    `SELECT (
      r.rolcanlogin AND NOT r.rolsuper AND NOT r.rolcreatedb AND NOT r.rolcreaterole
      AND NOT r.rolreplication AND NOT r.rolbypassrls
      AND NOT EXISTS (SELECT 1 FROM pg_auth_members WHERE member = r.oid)
      AND d.datdba <> r.oid
      AND has_database_privilege(r.oid, d.oid, 'CONNECT')
      AND NOT has_database_privilege(r.oid, d.oid, 'CREATE')
      AND NOT has_database_privilege(r.oid, d.oid, 'TEMP')
      AND has_schema_privilege(r.oid, 'public', 'USAGE')
      AND NOT has_schema_privilege(r.oid, 'public', 'CREATE')
      AND has_table_privilege(r.oid, 'public.todos', 'SELECT')
      AND has_table_privilege(r.oid, 'public.todos', 'INSERT')
      AND has_table_privilege(r.oid, 'public.todos', 'UPDATE')
      AND has_table_privilege(r.oid, 'public.todos', 'DELETE')
      AND NOT has_table_privilege(r.oid, 'public.todos', 'TRUNCATE,REFERENCES,TRIGGER')
      AND has_table_privilege(r.oid, 'public.todo_categories', 'SELECT')
      AND NOT has_table_privilege(r.oid, 'public.todo_categories', 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      AND NOT has_table_privilege(r.oid, 'public.sequelize_meta', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      AND NOT EXISTS (
        SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relowner = r.oid
      )
    ) AS permitted
    FROM pg_roles r CROSS JOIN pg_database d
    WHERE r.rolname = :runtime AND d.datname = current_database()`,
    { replacements: { runtime }, type: QueryTypes.SELECT },
  );
  if (rows.length !== 1 || rows[0]?.permitted !== true)
    throw new DatabaseOperationError(
      'Runtime privileges are missing or exceed the approved contract.',
    );
  return { role: runtime, permitted: true };
}
