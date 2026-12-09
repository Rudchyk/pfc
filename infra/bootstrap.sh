#!/usr/bin/env bash
# Run only from a reviewed, trusted infrastructure revision on the target host.
set -euo pipefail
export LC_ALL=C
PATH=/usr/sbin:/usr/bin:/sbin:/bin
export PATH
umask 077

fail() { printf 'PFC bootstrap: %s\n' "$*" >&2; exit 1; }

usage() {
  printf '%s\n' 'Usage: sudo bash infra/bootstrap.sh --environment=staging|production --app=web --port=<1024-65535> --check|--apply'
  printf '%s\n' 'Checks or creates the initial project layout, account and service files. Never starts a service.'
}

parse_args() {
  local arg
  app= port= mode= environment=
  for arg in "$@"; do
    case "$arg" in
      --help) usage; exit 0 ;;
      --environment=*) [[ -z "$environment" ]] || fail 'Duplicate environment.'; environment=${arg#*=}; [[ -n "$environment" ]] || fail 'Empty environment.' ;;
      --app=*) [[ -z "$app" ]] || fail 'Duplicate app.'; app=${arg#*=}; [[ -n "$app" ]] || fail 'Empty app.' ;;
      --port=*) [[ -z "$port" ]] || fail 'Duplicate port.'; port=${arg#*=}; [[ -n "$port" ]] || fail 'Empty port.' ;;
      --check|--apply) [[ -z "$mode" ]] || fail 'Duplicate mode.'; mode=$arg ;;
      *) fail 'Unknown argument.' ;;
    esac
  done
  [[ "$environment" == staging || "$environment" == production ]] || fail 'Select an explicit environment (staging or production).'
  [[ "$app" == web ]] || fail 'Select an approved app (--app=web).'
  [[ "$port" =~ ^[1-9][0-9]{3,4}$ ]] && (( port >= 1024 && port <= 65535 )) || fail 'Select an explicit unprivileged TCP port.'
  [[ -n "$mode" ]] || fail 'Select --check or --apply.'
}

# Existing managed paths are reused only if their ownership and mode match.
check_path() {
  local path=$1 kind=$2 mode=$3 actual
  [[ ! -L "$path" ]] || fail "Symlink refused: $path"
  [[ -e "$path" ]] || return 0
  if [[ "$kind" == dir ]]; then
    [[ -d "$path" ]] || fail "Expected directory: $path"
  else
    [[ -f "$path" ]] || fail "Expected regular file: $path"
    [[ $(stat -c %h -- "$path") == 1 ]] || fail "Hard link refused: $path"
  fi
  actual=$(stat -c '%u:%g:%a' -- "$path")
  [[ "$actual" == "0:0:$mode" ]] || fail "Ownership or mode differs: $path"
}

check_host_dir() {
  local path=$1 perms
  [[ ! -L "$path" && -d "$path" ]] || fail "Unsafe host directory: $path"
  [[ $(stat -c '%u:%g' -- "$path") == 0:0 ]] || fail "Host directory is not root-owned: $path"
  perms=$(stat -c %a -- "$path")
  (( (8#$perms & 022) == 0 )) || fail "Host directory is writable by others: $path"
}

check_copy() {
  local source=$1 target=$2
  [[ -f "$source" && ! -L "$source" ]] || fail "Missing source file: $source"
  check_path "$target" file 644
  if [[ -e "$target" ]]; then
    cmp -s -- "$source" "$target" || fail "Existing configuration differs: $target (use the infra revision workflow)."
  fi
}

check_port() {
  local listeners
  listeners=$(ss -H -ltn "sport = :$port") || fail 'Unable to inspect TCP listeners.'
  [[ -z "$listeners" ]] || fail "TCP port $port is already listening."
}

check_identity() {
  local account group name pw uid gid account_gid gecos home shell members status
  group=$(getent group "$runtime_user") || { status=$?; [[ $status == 2 ]] || fail 'Group lookup failed.'; group=; }
  account=$(getent passwd "$runtime_user") || { status=$?; [[ $status == 2 ]] || fail 'User lookup failed.'; account=; }
  if [[ -n "$group" ]]; then
    IFS=: read -r name pw gid members <<< "$group"
    [[ "$name" == "$runtime_user" && "$gid" != 0 && -z "$members" ]] || fail 'Existing runtime group is not dedicated.'
    # Reject a project group used as the primary group of another account.
    getent passwd | awk -F: -v group="$gid" -v user="$runtime_user" '$4 == group && $1 != user { exit 1 }' || fail 'Runtime group is shared with another user.'
  fi
  if [[ -n "$account" ]]; then
    [[ -n "$group" ]] || fail 'Existing runtime user has no matching group.'
    IFS=: read -r name pw uid account_gid gecos home shell <<< "$account"
    [[ "$name" == "$runtime_user" && "$uid" != 0 && "$account_gid" == "$gid" && "$home" == /nonexistent && "$shell" == /usr/sbin/nologin ]] || fail 'Existing runtime user does not match the approved service identity.'
    [[ $(id -G "$runtime_user") == "$gid" ]] || fail 'Existing runtime user has supplementary groups.'
  fi
}

check_environment_file() {
  check_path "$env_file" file 600
  if [[ -e "$env_file" ]]; then
    # Do not source, parse credentials or print contents of this private file.
    # The bootstrap-owned PORT line must be unambiguous. Systemd loads the file at runtime.
    awk -v port="$port" '
      /^[[:space:]]*PORT[[:space:]]*=/ { count++; if ($0 != "PORT=" port) bad=1 }
      END { exit !(count == 1 && !bad) }
    ' "$env_file" || fail 'Existing runtime file has an absent, ambiguous or different PORT; no changes made.'
  fi
}

# A stopped peer environment still owns its configured port. Do not inspect secrets.
check_peer_port() {
  local other path peer_file peer_port
  if [[ "$environment" == staging ]]; then other=production; else other=staging; fi
  for path in "$project_base/$other" "$project_base/$other/shared"; do check_path "$path" dir 755; done
  check_path "$project_base/$other/shared/config" dir 700
  peer_file=$project_base/$other/shared/config/$app.env
  check_path "$peer_file" file 600
  [[ -e "$peer_file" ]] || return 0
  peer_port=$(awk '
    /^[[:space:]]*PORT[[:space:]]*=/ { count++; if ($0 ~ /^PORT=[1-9][0-9]*$/) value=substr($0,6); else bad=1 }
    END { if (count != 1 || bad || value+0 < 1024 || value+0 > 65535) exit 1; print value }
  ' "$peer_file") || fail 'Peer environment has invalid PORT configuration.'
  [[ "$peer_port" != "$port" ]] || fail 'Port is already allocated to the other environment.'
}

check_layout() {
  local path
  for path in /srv /usr /usr/local /etc /etc/systemd /etc/systemd/system; do check_host_dir "$path"; done
  if [[ -e /usr/local/libexec || -L /usr/local/libexec ]]; then check_host_dir /usr/local/libexec; fi
  for path in "$project_base" "$project_root" "$project_root/apps" "$app_root" "$app_root/releases" "$project_root/infra" "$project_root/infra/revisions" "$project_root/shared" "$project_root/shared/data" "$project_root/shared/data/$app" /usr/local/libexec/pfc "/usr/local/libexec/pfc/$environment"; do
    check_path "$path" dir 755
  done
  check_path "$project_root/shared/config" dir 700
  # The release pointer belongs exclusively to the subsequent deployment workflow.
  [[ ! -e "$app_root/current" && ! -L "$app_root/current" ]] || fail 'Application already has a current release; bootstrap is for initial provisioning only.'
  check_environment_file
  check_peer_port
  check_copy "$unit_source" "$unit_target"
  check_copy "$guard_source" "$guard_target"
}

check_service() {
  local info state fragment dropins load rc=0
  info=$(systemctl show "$service" -p LoadState -p ActiveState -p FragmentPath -p DropInPaths) || rc=$?
  load=$(printf '%s\n' "$info" | sed -n 's/^LoadState=//p')
  # Some systemd versions return nonzero for an absent unit. Only accept an
  # explicit not-found result, never an empty/failed manager response.
  (( rc == 0 )) || [[ "$load" == not-found ]] || fail 'Unable to inspect systemd service.'
  state=$(printf '%s\n' "$info" | sed -n 's/^ActiveState=//p')
  fragment=$(printf '%s\n' "$info" | sed -n 's/^FragmentPath=//p')
  dropins=$(printf '%s\n' "$info" | sed -n 's/^DropInPaths=//p')
  [[ "$state" == inactive || "$state" == failed ]] || fail 'Service is not inactive.'
  [[ "$load" == loaded || "$load" == not-found ]] || fail 'Unexpected systemd load state.'
  [[ -z "$dropins" ]] || fail 'Existing systemd drop-ins require review.'
  if [[ "$load" == loaded ]]; then
    [[ "$fragment" == "$unit_target" ]] || fail 'Conflicting systemd unit exists.'
  else
    [[ -z "$fragment" ]] || fail 'Conflicting systemd unit exists.'
  fi
}

check_all() {
  check_layout
  check_identity
  check_service
  check_port
  systemd-analyze verify "$unit_source" || fail 'Systemd unit validation failed.'
}

create_dir() {
  local path=$1 mode=$2
  check_path "$path" dir "$mode"
  [[ -d "$path" ]] || install -d -o root -g root -m "$mode" -- "$path"
}

install_copy() {
  local source=$1 target=$2
  check_copy "$source" "$target"
  [[ -e "$target" ]] || install -o root -g root -m 0644 -- "$source" "$target"
}

apply_bootstrap() {
  local path
  check_host_dir /run
  check_path /run/pfc-bootstrap.lock file 600
  exec 9>>/run/pfc-bootstrap.lock
  flock -n 9 || fail 'Another bootstrap is running.'
  check_all
  getent group "$runtime_user" >/dev/null || groupadd --system "$runtime_user"
  getent passwd "$runtime_user" >/dev/null || useradd --system --gid "$runtime_user" --home-dir /nonexistent --no-create-home --shell /usr/sbin/nologin "$runtime_user"
  check_identity
  for path in "$project_base" "$project_root" "$project_root/apps" "$app_root" "$app_root/releases" "$project_root/infra" "$project_root/infra/revisions" "$project_root/shared" "$project_root/shared/data" "$project_root/shared/data/$app"; do create_dir "$path" 755; done
  create_dir "$project_root/shared/config" 700
  if [[ ! -d /usr/local/libexec ]]; then create_dir /usr/local/libexec 755; fi
  create_dir /usr/local/libexec/pfc 755
  create_dir "/usr/local/libexec/pfc/$environment" 755
  check_environment_file
  if [[ ! -e "$env_file" ]]; then
    (set -o noclobber; printf 'PORT=%s\n' "$port" > "$env_file")
    check_environment_file
  fi
  install_copy "$guard_source" "$guard_target"
  install_copy "$unit_source" "$unit_target"
  systemd-analyze verify "$unit_target" || fail 'Installed unit validation failed.'
  printf '%s\n' 'Bootstrap installed; no release, credentials, database, daemon-reload, enable or start performed.'
}

node_supported() {
  local actual=$1 minimum=$2 major minor patch min_major min_minor min_patch
  [[ $actual =~ ^v(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})$ ]] || return 1
  major=${BASH_REMATCH[1]} minor=${BASH_REMATCH[2]} patch=${BASH_REMATCH[3]}
  [[ $minimum =~ ^(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})$ ]] || return 1
  min_major=${BASH_REMATCH[1]} min_minor=${BASH_REMATCH[2]} min_patch=${BASH_REMATCH[3]}
  (( major == min_major && (minor > min_minor || (minor == min_minor && patch >= min_patch)) ))
}

main() {
  parse_args "$@"
  (( EUID == 0 )) || fail 'Run with sudo on the approved target host.'
  [[ $(cat /proc/1/comm) == systemd && $(uname -s) == Linux && $(uname -m) == x86_64 ]] || fail 'Requires Linux/amd64 with systemd as PID 1.'
  local tool expected_node
  for tool in ss systemctl systemd-analyze getent groupadd useradd install stat cmp awk flock; do
    command -v "$tool" >/dev/null || fail "Required command unavailable: $tool"
  done
  source_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
  expected_node=$(cat "$source_dir/../.nvmrc")
  [[ -x /usr/bin/node && -n "$expected_node" ]] && node_supported "$(/usr/bin/node --version)" "$expected_node" || fail "Requires Node >=$expected_node within the same major at /usr/bin/node; installer does not change the shared runtime."
  project_base=/srv/pfc
  project_root=$project_base/$environment
  app_root=$project_root/apps/$app
  runtime_user=pfc-$app-$environment
  service=$runtime_user.service
  env_file=$project_root/shared/config/$app.env
  unit_source=$source_dir/systemd/$service
  unit_target=/etc/systemd/system/$service
  guard_source=$source_dir/systemd/$app-preflight.mjs
  guard_target=/usr/local/libexec/pfc/$environment/$app-preflight.mjs
  check_all
  printf 'Environment=%s app=%s service=%s port=%s root=%s mode=%s\n' "$environment" "$app" "$service" "$port" "$project_root" "$mode"
  if [[ "$mode" == --apply ]]; then apply_bootstrap; else printf '%s\n' 'Preflight passed; no changes made.'; fi
}

if [[ ${BASH_SOURCE[0]} == "$0" ]]; then main "$@"; fi
