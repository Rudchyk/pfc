#!/usr/bin/env bash
# Invoke as the operator, not as root. Only psql runs as the cluster administrator.
set -euo pipefail
fail() { printf 'PFC database provisioning: %s\n' "$*" >&2; exit 1; }
host= environment= port= mode= confirm=
for arg in "$@"; do
  case "$arg" in
    --host=*) [[ -z "$host" ]] || fail 'Duplicate host'; host=${arg#*=} ;;
    --environment=*) [[ -z "$environment" ]] || fail 'Duplicate environment'; environment=${arg#*=} ;;
    --port=*) [[ -z "$port" ]] || fail 'Duplicate port'; port=${arg#*=} ;;
    --confirm=*) [[ -z "$confirm" ]] || fail 'Duplicate confirmation'; confirm=${arg#*=} ;;
    --check|--apply) [[ -z "$mode" ]] || fail 'Duplicate mode'; mode=$arg ;;
    *) fail 'Unknown option' ;;
  esac
done
[[ $EUID != 0 && -n "$host" && "$host" == "$(hostname)" ]] || fail 'Explicit matching hostname and unprivileged operator required'
[[ "$port" =~ ^[1-9][0-9]{0,4}$ ]] && ((port <= 65535)) || fail 'Explicit PostgreSQL port required'
case "$environment" in
  staging) db=pfc_staging ;;
  production) db=pfc_prod ;;
  *) fail 'Explicit staging or production required' ;;
esac
case "$mode" in
  --check) [[ -z "$confirm" ]] || fail 'Do not confirm check mode'; apply=false ;;
  --apply) [[ "$confirm" == "create-$db" ]] || fail 'Explicit create confirmation required'; apply=true ;;
  *) fail 'Choose --check or --apply' ;;
esac
printf 'Host=%s environment=%s db=%s port=%s mode=%s\n' "$host" "$environment" "$db" "$port" "$mode"
sudo -u postgres /usr/bin/env -i PATH=/usr/bin:/bin /usr/bin/psql -X \
  --host=/var/run/postgresql --port="$port" --username=postgres --dbname=postgres \
  --set=ON_ERROR_STOP=1 --set=db="$db" --set=migrate="${db}_migrate" \
  --set=runtime="${db}_runtime" --set=port="$port" --set=apply="$apply" <<'SQL'
SELECT current_database() = 'postgres' AND current_user = 'postgres'
  AND session_user = 'postgres' AND inet_server_addr() IS NULL
  AND current_setting('port') = :'port' AND NOT pg_is_in_recovery()
  AND current_setting('server_version_num')::int >= 150000
  AND (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS valid
\gset
\if :valid
\else
  \warn Unexpected PostgreSQL identity or version
  SELECT 1/0;
\endif
SELECT current_database(), current_user, current_setting('port'),
  current_setting('server_version'), pg_postmaster_start_time();
\if :apply
  SELECT pg_try_advisory_lock(741319, 66) AS locked \gset
  \if :locked
  \else
    \warn Provisioning lock unavailable
    SELECT 1/0;
  \endif
\endif
SELECT datname, pg_get_userbyid(datdba) AS owner, datallowconn
  FROM pg_database WHERE datname = :'db';
SELECT rolname, rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls
  FROM pg_roles WHERE rolname IN (:'migrate', :'runtime');
SELECT NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'db')
  AND NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN (:'migrate', :'runtime')) AS absent
\gset
\if :absent
  \echo Target database and roles are absent.
\else
  \warn Target objects already exist; no creation or adoption permitted.
  SELECT 1/0;
\endif
\if :apply
  SELECT format('CREATE ROLE %I NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS', :'migrate') \gexec
  SELECT format('CREATE ROLE %I NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS', :'runtime') \gexec
  SELECT format('CREATE DATABASE %I OWNER %I TEMPLATE template0 ENCODING %L ALLOW_CONNECTIONS false', :'db', :'migrate', 'UTF8') \gexec
  SELECT format('REVOKE ALL ON DATABASE %I FROM PUBLIC', :'db') \gexec
  SELECT format('GRANT CONNECT ON DATABASE %I TO %I', :'db', :'runtime') \gexec
  SELECT format('ALTER DATABASE %I ALLOW_CONNECTIONS true', :'db') \gexec
  \connect :db
  REVOKE ALL ON SCHEMA public FROM PUBLIC;
  SELECT format('GRANT USAGE ON SCHEMA public TO %I', :'runtime') \gexec
  \echo Created database and disabled-login roles. Passwords, login and migrations require separate steps.
\else
  \echo Check passed; no target changes made.
\endif
SQL
