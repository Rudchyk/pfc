import { QueryTypes, type Sequelize } from 'sequelize';

// A deliberately conservative catalog check, independent of the application tables.
// A missing ledger alone (or zero rows in known tables) is not proof of a pristine DB.
// Standard template0 has only system schemas and the default plpgsql extension.
// Treat inconclusive/unreadable results as not pristine; never grant the exception.
export async function isPristineInitialDatabase(database: Sequelize): Promise<boolean> {
  try {
    const rows = await database.query<{ pristine: boolean }>(
      `SELECT NOT (
        to_regnamespace('public') IS NULL
        OR to_regclass('public.sequelize_meta') IS NOT NULL
        OR EXISTS (
          SELECT 1 FROM pg_catalog.pg_namespace
          WHERE nspname NOT IN ('public', 'pg_catalog', 'pg_toast', 'information_schema')
        )
        OR EXISTS (
          SELECT 1 FROM pg_catalog.pg_depend
          WHERE refclassid = 'pg_namespace'::regclass
            AND refobjid = to_regnamespace('public')
        )
        OR EXISTS (
          SELECT 1 FROM pg_catalog.pg_class
          WHERE relnamespace = to_regnamespace('public') OR oid >= 16384
        )
        OR EXISTS (
          SELECT 1 FROM pg_catalog.pg_extension WHERE extname <> 'plpgsql'
        )
        OR EXISTS (SELECT 1 FROM pg_catalog.pg_largeobject_metadata)
        OR EXISTS (SELECT 1 FROM pg_catalog.pg_event_trigger)
        OR EXISTS (SELECT 1 FROM pg_catalog.pg_publication)
        OR EXISTS (SELECT 1 FROM pg_catalog.pg_foreign_server)
        OR EXISTS (SELECT 1 FROM pg_catalog.pg_foreign_data_wrapper)
        OR EXISTS (SELECT 1 FROM pg_catalog.pg_default_acl)
        OR EXISTS (
          SELECT 1 FROM pg_catalog.pg_subscription
          WHERE subdbid = (SELECT oid FROM pg_catalog.pg_database WHERE datname = current_database())
        )
        -- Normal user-created objects have OIDs >= FirstNormalObjectId (16384).
        -- Also reject nonstandard objects in system schemas and database-local
        -- dependencies; a customized template may conservatively require backup.
        OR EXISTS (SELECT 1 FROM pg_catalog.pg_proc WHERE oid >= 16384)
        OR EXISTS (SELECT 1 FROM pg_catalog.pg_type WHERE oid >= 16384)
        OR EXISTS (SELECT 1 FROM pg_catalog.pg_operator WHERE oid >= 16384)
        OR EXISTS (SELECT 1 FROM pg_catalog.pg_cast WHERE oid >= 16384)
        OR EXISTS (SELECT 1 FROM pg_catalog.pg_am WHERE oid >= 16384)
        OR EXISTS (SELECT 1 FROM pg_catalog.pg_language WHERE oid >= 16384)
        OR EXISTS (SELECT 1 FROM pg_catalog.pg_collation WHERE oid >= 16384)
        OR EXISTS (SELECT 1 FROM pg_catalog.pg_conversion WHERE oid >= 16384)
        OR EXISTS (SELECT 1 FROM pg_catalog.pg_opclass WHERE oid >= 16384)
        OR EXISTS (SELECT 1 FROM pg_catalog.pg_opfamily WHERE oid >= 16384)
        OR EXISTS (SELECT 1 FROM pg_catalog.pg_ts_config WHERE oid >= 16384)
        OR EXISTS (SELECT 1 FROM pg_catalog.pg_ts_dict WHERE oid >= 16384)
        OR EXISTS (SELECT 1 FROM pg_catalog.pg_ts_parser WHERE oid >= 16384)
        OR EXISTS (SELECT 1 FROM pg_catalog.pg_ts_template WHERE oid >= 16384)
        OR EXISTS (SELECT 1 FROM pg_catalog.pg_transform WHERE oid >= 16384)
        OR EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE oid >= 16384)
        OR EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE oid >= 16384)
        OR EXISTS (SELECT 1 FROM pg_catalog.pg_rewrite WHERE oid >= 16384)
        OR EXISTS (SELECT 1 FROM pg_catalog.pg_depend WHERE objid >= 16384)
        OR EXISTS (
          SELECT 1 FROM pg_catalog.pg_shdepend
          WHERE dbid = (SELECT oid FROM pg_catalog.pg_database WHERE datname = current_database())
            AND objid >= 16384
        )
      ) AS pristine`,
      { type: QueryTypes.SELECT },
    );
    return rows.length === 1 && rows[0]?.pristine === true;
  } catch {
    return false;
  }
}
