#!/usr/bin/env bash
# PFC #108: one-time read-only web-component evidence collection.
# No configuration contents, process arguments, installation or ownership inference.
set -euo pipefail
export LC_ALL=C
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
unset BASH_ENV ENV
[[ $# -eq 1 && "$1" == --host=shared ]] || { echo 'Usage: bash inventory.sh --host=shared' >&2; exit 2; }
[[ "$(hostname -s)" == shared ]] || { echo 'Host mismatch' >&2; exit 2; }
[[ "$EUID" -eq 0 ]] || { echo 'Root required for metadata visibility' >&2; exit 2; }

section() { printf '\n=== %s ===\n' "$1"; }
probe() {
  local label="$1"
  shift
  printf '\n--- %s ---\n' "$label"
  if timeout 30 "$@" 2>/dev/null; then
    printf 'PROBE_OK (ownership not established)\n'
  else
    printf 'BLOCKED_OR_PARTIAL\n'
  fi
}

section 'Identity'
hostname -s
date -u +%FT%TZ
printf '%s\n' 'Component: web' 'Environments: staging, production' 'Shared and database resources are dependency candidates only, not owned by web by default.'
section 'Systemd'
probe units bash -o pipefail -c 'systemctl list-unit-files --no-legend --no-pager | awk "\$1 ~ /pfc/ {print \$1,\$2}"'
probe loaded bash -o pipefail -c 'systemctl list-units --all --no-legend --no-pager | awk "\$1 ~ /pfc/ {print \$1,\$2,\$3,\$4}"'
for unit in pfc-web-production.service pfc-web-staging.service pfc-db-backup.service pfc-db-backup.timer pfc-backup-monitoring.service pfc-backup-monitoring.timer; do
  probe "$unit" systemctl show "$unit" --no-pager -p Id -p LoadState -p ActiveState -p SubState -p UnitFileState -p FragmentPath -p DropInPaths -p User -p Group -p MainPID -p WorkingDirectory -p Requires -p Wants -p Triggers -p TriggeredBy
done
section 'Listeners and processes (no arguments)'
probe listeners bash -o pipefail -c 'ss -lntpH | awk "\$4 ~ /:(7100|7101|5432)$/ {print}"'
probe processes bash -o pipefail -c 'ps -eo pid,ppid,user,group,comm | awk "NR==1 || \$3 ~ /^pfc/ || \$4 ~ /^pfc/"'
section 'Web component paths (no file contents)'
for env in staging production; do
  for path in "/srv/pfc/$env/apps/web" "/srv/pfc/$env/apps/web/current" "/srv/pfc/$env/apps/web/releases" "/srv/pfc/$env/shared/config/web.env" "/usr/local/libexec/pfc/$env/web-preflight.mjs" "/etc/systemd/system/pfc-web-$env.service"; do
    if [[ -e "$path" || -L "$path" ]]; then
      probe "$path" stat -c '%F %a %U %G %s %N' -- "$path"
    else
      printf 'ABSENT %s\n' "$path"
    fi
  done
done
section 'Filesystem dependency metadata (no file contents)'
for root in /srv/pfc /etc/nginx /etc/prometheus /etc/systemd/system /etc/sudoers.d /etc/cron.d /etc/logrotate.d /usr/local/bin /usr/local/sbin /usr/local/lib /usr/local/libexec/pfc /run /var/lib/node_exporter /var/lib/prometheus /var/log; do
  if [[ ! -d "$root" || -L "$root" ]]; then
    printf 'NOT_VERIFIED %s\n' "$root"
    continue
  fi
  if [[ "$root" == /srv/pfc || "$root" == /usr/local/libexec/pfc ]]; then
    probe "$root" find -P "$root" -xdev -maxdepth 5 -printf '%y %m %u %g %s %p -> %l\n'
  else
    probe "$root" find -P "$root" -xdev -maxdepth 4 -iname '*pfc*' -printf '%y %m %u %g %s %p -> %l\n'
  fi
done
section 'Local accounts (no password fields)'
probe users bash -o pipefail -c 'getent passwd | awk -F: "\$1 ~ /^pfc/ {print \$1,\$3,\$4,\$6,\$7}"'
probe groups bash -o pipefail -c 'getent group | awk -F: "\$1 ~ /^pfc/ {print \$1,\$3,\$4}"'
section 'Shared service state'
for unit in nginx prometheus alertmanager grafana-server alloy loki cloudflared postgresql; do
  probe "$unit" systemctl show "$unit" --no-pager -p Id -p LoadState -p ActiveState -p SubState
done
section 'Remaining evidence'
printf '%s\n' 'NOT_VERIFIED: PostgreSQL catalog and role dependencies (separate DB authorization required).' 'NOT_VERIFIED: effective configuration references, firewall, cron contents, external consumers, archive integrity and offsite recovery.' 'No ownership or removal authorization inferred from names. Shared DB, roles, operator and provider resources require last-consumer proof. Review all output before sharing.'
