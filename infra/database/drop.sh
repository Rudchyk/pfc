#!/usr/bin/env bash
# Destructive only for an unused initial staging fixture, never production.
# Invoke as the operator, not as root. Stop all other lifecycle operations.
set -euo pipefail
fail() { printf 'PFC database drop: %s\n' "$*" >&2; exit 1; }
host=shared port=5432 db= confirm= mode=--apply
seen_host= seen_port= seen_db= seen_confirm= seen_check=
for arg in "$@"; do
  case "$arg" in
    --host=*) [[ -z "$seen_host" ]] || fail 'Duplicate host'; seen_host=1; host=${arg#*=} ;;
    --port=*) [[ -z "$seen_port" ]] || fail 'Duplicate port'; seen_port=1; port=${arg#*=} ;;
    --db=*) [[ -z "$seen_db" ]] || fail 'Duplicate database'; seen_db=1; db=${arg#*=} ;;
    --confirm=*) [[ -z "$seen_confirm" ]] || fail 'Duplicate confirmation'; seen_confirm=1; confirm=${arg#*=} ;;
    --check) [[ -z "$seen_check" ]] || fail 'Duplicate check mode'; seen_check=1; mode=--check ;;
    *) fail 'Unknown option' ;;
  esac
done
[[ $EUID != 0 && -n "$host" && "$host" == "$(hostname)" ]] || fail 'Matching hostname and unprivileged operator required'
[[ "$port" =~ ^[1-9][0-9]{0,4}$ ]] && ((port <= 65535)) || fail 'Invalid PostgreSQL port'
[[ "$db" == pfc_staging ]] || fail 'Only disposable initial pfc_staging may be dropped'
if [[ "$mode" == --check ]]; then
  [[ -z "$seen_confirm" ]] || fail 'Do not confirm check mode'
  apply=false
else
  [[ "$confirm" == "$db" ]] || fail 'Exact --confirm=pfc_staging required'
  apply=true
fi
printf 'Host=%s db=%s port=%s mode=%s\n' "$host" "$db" "$port" "$mode"
psql_admin() {
  sudo -u postgres /usr/bin/env -i PATH=/usr/bin:/bin /usr/bin/psql -X -w \
    --host=/var/run/postgresql --port="$port" --username=postgres \
    --set=ON_ERROR_STOP=1 --set=db="$db" --set=port="$port" \
    --set=migrate="${db}_migrate" --set=runtime="${db}_runtime" "$@"
}
# Verify pristine catalog with the existing canonical initial-migration predicate.
# No writes. Capture the exact database OID; never adopt a replacement database.
identity=$(psql_admin --dbname="$db" --quiet --tuples-only --no-align <<'SQL'
SELECT current_database() = :'db' AND current_user = 'postgres'
  AND session_user = 'postgres' AND inet_server_addr() IS NULL
  AND current_setting('port') = :'port' AND NOT pg_is_in_recovery()
  AND current_setting('server_version_num')::int >= 150000
  AND (SELECT rolsuper FROM pg_roles WHERE rolname = current_user)
  AND (SELECT pg_get_userbyid(datdba) = :'migrate' FROM pg_database WHERE datname = current_database())
  AS valid
\gset
\if :valid
\else
  DO $$ BEGIN RAISE EXCEPTION 'Unexpected PostgreSQL identity, version or database owner'; END; $$;
\endif
SELECT NOT (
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
      ) AS pristine
\gset
\if :pristine
\else
  DO $$ BEGIN RAISE EXCEPTION 'Database is not pristine; drop refused'; END; $$;
\endif
SELECT oid::text || '|' || extract(epoch FROM pg_postmaster_start_time())::text
FROM pg_database WHERE datname = current_database();
SQL
)
IFS='|' read -r oid started <<< "$identity"
[[ "$oid" =~ ^[0-9]+$ && "$started" =~ ^[0-9]+([.][0-9]+)?$ ]] || fail 'Cannot verify target database identity'
# Revalidate the same target and disabled, isolated roles from maintenance DB.
# The canonical cluster provisioning lock is held through drop and role cleanup.
psql_admin --dbname=postgres --set=oid="$oid" --set=started="$started" --set=apply="$apply" <<'SQL'
SELECT current_database() = 'postgres' AND current_user = 'postgres'
  AND session_user = 'postgres' AND inet_server_addr() IS NULL
  AND current_setting('port') = :'port' AND NOT pg_is_in_recovery()
  AND extract(epoch FROM pg_postmaster_start_time())::text = :'started'
  AND current_setting('server_version_num')::int >= 150000
  AND (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS valid
\gset
\if :valid
\else
  DO $$ BEGIN RAISE EXCEPTION 'Unexpected PostgreSQL identity or version'; END; $$;
\endif
\if :apply
  SELECT pg_try_advisory_lock(741319, 66) AS locked \gset
  \if :locked
  \else
    DO $$ BEGIN RAISE EXCEPTION 'Provisioning lock unavailable'; END; $$;
  \endif
\endif
SELECT datname, pg_get_userbyid(datdba) AS owner, oid
FROM pg_database WHERE datname = :'db';
SELECT rolname, rolcanlogin, rolpassword IS NOT NULL AS password_set
FROM pg_authid WHERE rolname IN (:'migrate', :'runtime');
SELECT EXISTS (
  SELECT 1 FROM pg_database WHERE datname = :'db' AND oid = :'oid'::oid
    AND pg_get_userbyid(datdba) = :'migrate'
) AND (
  SELECT count(*) = 2 FROM pg_authid
  WHERE rolname IN (:'migrate', :'runtime')
    AND NOT rolcanlogin AND rolpassword IS NULL
    AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole
    AND NOT rolreplication AND NOT rolbypassrls
) AND NOT EXISTS (
  SELECT 1 FROM pg_auth_members m JOIN pg_authid r ON r.oid IN (m.roleid, m.member)
  WHERE r.rolname IN (:'migrate', :'runtime')
) AND NOT EXISTS (
  SELECT 1 FROM pg_db_role_setting s JOIN pg_authid r ON r.oid = s.setrole
  WHERE r.rolname IN (:'migrate', :'runtime')
) AND NOT EXISTS (
  SELECT 1 FROM pg_stat_activity WHERE datname = :'db'
) AND NOT EXISTS (
  SELECT 1 FROM pg_shdepend d JOIN pg_authid r ON r.oid = d.refobjid
  WHERE d.refclassid = 'pg_authid'::regclass AND r.rolname IN (:'migrate', :'runtime')
    AND d.dbid <> :'oid'::oid
    AND NOT (d.dbid = 0 AND d.classid = 'pg_database'::regclass AND d.objid = :'oid'::oid)
) AS safe
\gset
\if :safe
\else
  DO $$ BEGIN RAISE EXCEPTION 'Target, disabled roles, active connections or external dependencies prevent drop'; END; $$;
\endif
\if :apply
  SELECT format('DROP DATABASE %I', :'db') \gexec
  SELECT format('DROP ROLE %I, %I', :'runtime', :'migrate') \gexec
  \echo Dropped the disposable initial staging database and its two roles.
\else
  \echo Check passed; no target changes made.
\endif
SQL
