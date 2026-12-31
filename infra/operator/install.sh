#!/usr/bin/env bash
# Run only from a trusted, reviewed infrastructure checkout/archive.
set -euo pipefail
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
umask 022
fail() { echo "PFC operator installation: $*" >&2; exit 1; }
[[ $EUID = 0 ]] || fail 'Run using sudo'
[[ $# = 1 ]] || fail 'Specify --environment=staging, --environment=production or --upgrade-nginx or --upgrade-backup or --upgrade-prometheus or --upgrade-backup-monitoring or --upgrade-independent-lifecycle or --upgrade-lifecycle-fixes or --upgrade-alloy'
src=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
lib=/usr/local/libexec/pfc
protected() {
  [[ -d "$1" && ! -L "$1" && $(stat -c '%u' "$1") = 0 ]] || fail "Untrusted directory: $1"
  local mode
  mode=$(stat -c '%a' "$1")
  (( (8#$mode & 022) == 0 )) || fail "Writable protected directory: $1"
}
nginx_dirs() {
  local env=${1:-production} dir
  for dir in "/srv/pfc/$env/infra" "/srv/pfc/$env/infra/nginx" "/srv/pfc/$env/infra/nginx/revisions"; do
    if [[ ! -e "$dir" && ! -L "$dir" ]]; then
      install -d -o root -g root -m 0755 "$dir"
    fi
    protected "$dir"
  done
}
backup_dirs() {
  local dir
  for dir in /srv/pfc/production/infra/backup /srv/pfc/production/infra/backup/revisions; do
    if [[ ! -e "$dir" && ! -L "$dir" ]]; then
      install -d -o root -g root -m 0755 "$dir"
    fi
    protected "$dir"
  done
}
prometheus_dirs() {
  local env=${1:-production} dir
  for dir in "/srv/pfc/$env/infra" "/srv/pfc/$env/infra/prometheus" "/srv/pfc/$env/infra/prometheus/revisions"; do
    if [[ ! -e "$dir" && ! -L "$dir" ]]; then
      install -d -o root -g root -m 0755 "$dir"
    fi
    protected "$dir"
  done
}
monitor_dirs() {
  local dir
  for dir in /srv/pfc/production/infra/backup-monitoring /srv/pfc/production/infra/backup-monitoring/revisions; do
    if [[ ! -e "$dir" && ! -L "$dir" ]]; then
      install -d -o root -g root -m 0755 "$dir"
    fi
    protected "$dir"
  done
}
if [[ $1 = --upgrade-nginx || $1 = --upgrade-backup || $1 = --upgrade-prometheus || $1 = --upgrade-backup-monitoring || $1 = --upgrade-independent-lifecycle || $1 = --upgrade-lifecycle-fixes || $1 = --upgrade-alloy ]]; then
  # Explicit one-time trust-anchor extension from the reviewed #66 installer.
  # The archive's digest and source must have been verified by the operator.
  [[ $(hostname) = shared ]] || fail 'Unexpected host'
  for dir in /usr /usr/local /usr/local/libexec "$lib" /usr/local/sbin /run /srv /srv/pfc; do
    protected "$dir"
  done
  if [[ $1 != --upgrade-lifecycle-fixes && $1 != --upgrade-alloy ]]; then
    protected /srv/pfc/production
    protected /srv/pfc/production/infra
  fi
  anchor=$lib/infra-revision.py
  alias=/usr/local/sbin/pfc-infra
  [[ -L "$alias" && $(readlink "$alias") = "$anchor" && $(stat -c '%u' "$alias") = 0 ]] ||
    fail 'Unexpected pfc-infra command'
  [[ -f "$anchor" && ! -L "$anchor" && $(stat -c '%a:%u:%g:%h' "$anchor") = 755:0:0:1 ]] ||
    fail 'Unexpected existing trust anchor'
  if [[ -e /run/pfc-infra.lock || -L /run/pfc-infra.lock ]]; then
    [[ -f /run/pfc-infra.lock && ! -L /run/pfc-infra.lock &&
       $(stat -c '%a:%u:%g:%h' /run/pfc-infra.lock) = 600:0:0:1 ]] || fail 'Untrusted infra lock'
  fi
  umask 077
  exec 9>>/run/pfc-infra.lock
  flock -n 9 || fail 'Another infra operation is running'
  if [[ $1 = --upgrade-lifecycle-fixes || $1 = --upgrade-alloy ]]; then
    # Validate only existing scopes and their ancestors. Never initialize one.
    for dir in "$lib/infra-operator" "$lib/infra-operator/revisions" /srv/pfc/{staging,production}{,/infra,/infra/nginx,/infra/nginx/revisions,/infra/prometheus,/infra/prometheus/revisions,/infra/alloy,/infra/alloy/revisions,/apps,/apps/web} /srv/pfc/production/infra/{backup,backup/revisions,backup-monitoring,backup-monitoring/revisions}; do
      if [[ -e "$dir" || -L "$dir" ]]; then protected "$dir"; fi
    done
    for pending in /srv/pfc/{staging,production}/apps/web/.deploy-pending.json; do
      [[ ! -e "$pending" && ! -L "$pending" ]] || fail 'Recover pending Web deployment first'
    done
    [[ -f "$src/operator/infra-revision.py" && ! -L "$src/operator/infra-revision.py" ]] || fail 'Unexpected source trust anchor'
  fi
  for pending in "$lib/infra-operator/pending.json" /srv/pfc/{staging,production}/infra/pending.json /srv/pfc/{staging,production}/infra/nginx/pending.json /srv/pfc/production/infra/backup/pending.json /srv/pfc/{staging,production}/infra/prometheus/pending.json /srv/pfc/production/infra/backup-monitoring/pending.json /srv/pfc/{staging,production}/infra/alloy/pending.json; do
    [[ ! -e "$pending" && ! -L "$pending" ]] || fail 'Recover pending infra operation first'
  done
  old=$(sha256sum "$anchor" | cut -d' ' -f1)
  new=$(sha256sum "$src/operator/infra-revision.py" | cut -d' ' -f1)
  approved=8c432f4d5cf6240d3ca1cba63895b8f3d505be51ca6841c265881943b55913a2
  initial_nginx=3e1d8bdd049d61876c019e84c1046aa2a06f15ed7c95a92563a4d804a8a24674
  accepted_nginx=79c57ae241e1a795f12398f67014600b1d91c180f0d357d2b9944ce59f486ab9
  previous_backup=c2e0a0451ab2b80a5c98b44513f892202e024745d2a59785ba50db791f37768b
  accepted_backup=69f69779771cfc6138cd3b1b2b2fbbba2dc4cbde7d8f3805ce0497cac804777f
  accepted_prometheus=73e82785e5b3a88ee4af437806dabec76be17d4984c1df5a1423119caa6db46c
  accepted_backup_monitoring=f5dd77efacb3fabbc3b71cc45c517ae85a15ab303d1ba8d5f4cdb6bc755a7e6f
  accepted_lifecycle_fixes=046abd6f0f7e33159bbfc9b68471282ee564934be3bc80b8f5c0cbd77f3f394c
  accepted_alloy=de6d5fc6cf031f4b17d827b7d9c031a0659a31b839b281fa72ff7c3b77230920
  if [[ $1 = --upgrade-alloy ]]; then
    [[ $new = "$accepted_alloy" ]] || fail 'Source differs from reviewed Alloy trust anchor'
    [[ $old = "$accepted_lifecycle_fixes" || $old = "$new" ]] || fail 'Expected reviewed lifecycle-fixes trust anchor'
  elif [[ $new = "$accepted_alloy" ]]; then
    fail 'Use the reviewed --upgrade-alloy trust-anchor extension'
  fi
  if [[ $1 = --upgrade-lifecycle-fixes ]]; then
    baseline_lifecycle=4e1b45493eeb88b19b62714c59b8e64e6af27f0dd51407640da4d0b003365f31
    [[ $new = "$accepted_lifecycle_fixes" ]] || fail 'Source differs from reviewed lifecycle-fixes anchor'
    [[ $old = "$baseline_lifecycle" || $old = "$new" ]] || fail 'Expected reviewed independent-lifecycle trust anchor'
  fi
  if [[ $1 = --upgrade-independent-lifecycle ]]; then
    [[ $old = "$accepted_backup_monitoring" || $old = "$new" ]] || fail 'Expected reviewed backup-monitoring trust anchor'
  fi
  if [[ $1 = --upgrade-backup-monitoring ]]; then
    [[ $old = "$accepted_prometheus" || $old = "$new" ]] || fail 'Expected reviewed Prometheus trust anchor'
  fi
  if [[ $1 = --upgrade-prometheus ]]; then
    [[ $old = "$accepted_backup" || $old = "$new" ]] || fail 'Expected reviewed #40 trust anchor'
  fi
  if [[ $1 = --upgrade-backup ]]; then
    [[ $old = "$accepted_nginx" || $old = "$previous_backup" || $old = "$new" ]] || fail 'Expected reviewed #38 or initial #40 trust anchor'
  fi
  if [[ $1 != --upgrade-lifecycle-fixes && $1 != --upgrade-alloy ]]; then
    [[ $old = "$approved" || $old = "$initial_nginx" || $old = "$accepted_nginx" || $old = "$previous_backup" || $old = "$accepted_backup" || $old = "$accepted_prometheus" || $old = "$accepted_backup_monitoring" || $old = "$new" ]] || fail 'Unknown installed trust anchor; refuse replacement'
  fi
  if [[ $old = "$initial_nginx" ]]; then
    # Withdraw the superseded apex vhost with its existing trusted command first.
    for obsolete in /srv/pfc/production/infra/nginx/current.json /etc/nginx/sites-enabled/pfc-production.conf; do
      [[ ! -e "$obsolete" && ! -L "$obsolete" ]] || fail 'Disable the superseded apex nginx revision and reload first'
    done
  fi
  /usr/bin/python3 -I -c 'import ast, pathlib, sys; ast.parse(pathlib.Path(sys.argv[1]).read_bytes())' "$src/operator/infra-revision.py"
  if [[ $1 != --upgrade-lifecycle-fixes && $1 != --upgrade-alloy ]]; then
    nginx_dirs production
    backup_dirs
    if [[ $1 = --upgrade-prometheus || $1 = --upgrade-backup-monitoring || $1 = --upgrade-independent-lifecycle ]]; then prometheus_dirs production; fi
    if [[ $1 = --upgrade-backup-monitoring || $1 = --upgrade-independent-lifecycle ]]; then monitor_dirs; fi
    if [[ $1 = --upgrade-independent-lifecycle && -d /srv/pfc/staging/infra ]]; then
      nginx_dirs staging
      prometheus_dirs staging
    fi
  fi
  if [[ $old != "$new" ]]; then
    tmp=$(mktemp "$lib/.infra-anchor.XXXXXX")
    trap 'rm -f -- "$tmp"' EXIT
    install -o root -g root -m 0755 "$src/operator/infra-revision.py" "$tmp"
    [[ $(sha256sum "$tmp" | cut -d' ' -f1) = "$new" ]] || fail 'Anchor checksum changed'
    mv -T -- "$tmp" "$anchor"
  fi
  echo 'Infrastructure trust-anchor extension installed; existing revisions retained; no service changes.'
  exit 0
fi
case "$1" in
  --environment=staging) env=staging ;;
  --environment=production) env=production ;;
  *) fail 'Unknown environment' ;;
esac
root=/srv/pfc/$env/db
account=pfc-db-$env
for dir in /usr /usr/local /usr/local/libexec "$lib" /usr/local/sbin /srv /srv/pfc "/srv/pfc/$env"; do
  protected "$dir"
done
[[ -f "/etc/systemd/system/pfc-web-$env.service" ]] || fail 'Bootstrap systemd first'
if getent passwd "$account" >/dev/null; then
  [[ $(getent passwd "$account" | cut -d: -f6,7) = '/nonexistent:/usr/sbin/nologin' ]] ||
    fail 'Unexpected existing database operating account'
  [[ $(id -gn "$account") = "$account" && $(id -Gn "$account") = "$account" ]] ||
    fail 'Unexpected existing account group membership'
  [[ $(id -u "$account") != 0 ]] || fail 'Invalid operating account'
else
  useradd --system --user-group --home-dir /nonexistent --shell /usr/sbin/nologin "$account"
fi
for dir in "$root" "$root/releases" "$lib/infra-operator" "$lib/infra-operator/revisions"; do
  if [[ ! -e "$dir" && ! -L "$dir" ]]; then
    install -d -o root -g root -m 0755 "$dir"
  fi
  protected "$dir"
done
if [[ ! -e "$root/config" && ! -L "$root/config" ]]; then
  install -d -o root -g "$account" -m 0710 "$root/config"
fi
[[ ! -L "$root/config" && -d "$root/config" &&
   $(stat -c '%a:%U:%G' "$root/config") = "710:root:$account" ]] ||
  fail 'Unexpected configuration directory'
for dir in "$root/backups" "$root/content"; do
  if [[ ! -e "$dir" && ! -L "$dir" ]]; then
    install -d -o "$account" -g "$account" -m 0700 "$dir"
  fi
  [[ ! -L "$dir" && -d "$dir" && $(stat -c '%a:%U:%G' "$dir") = "700:$account:$account" ]] ||
    fail "Unexpected private directory: $dir"
done
# Each installed file is published atomically. Refuse unknown symlinks or owners.
publish() {
  local from=$1 dest=$2 mode=$3 tmp
  if [[ -e "$dest" || -L "$dest" ]]; then
    [[ -f "$dest" && ! -L "$dest" && $(stat -c '%u:%g' "$dest") = '0:0' ]] ||
      fail "Unexpected installed file: $dest"
    if cmp -s "$from" "$dest" && [[ $(stat -c '%a' "$dest") = "$mode" ]]; then return; fi
    [[ ! -e "$lib/infra-operator/current.json" && "$dest" != "$lib/infra-revision.py" ]] ||
      fail "Use the infra revision workflow; bootstrap cannot replace $dest"
  fi
  tmp=$(mktemp "$lib/.operator.XXXXXX")
  install -o root -g root -m "$mode" "$from" "$tmp"
  mv -T -- "$tmp" "$dest"
}
for command in pfc-db-create pfc-db-drop pfc-db-migrate pfc-db-seed pfc-db-content                pfc-staging-deploy pfc-production-deploy; do
  dest=/usr/local/sbin/$command
  if [[ -e "$dest" || -L "$dest" ]]; then
    [[ -L "$dest" && $(readlink "$dest") = "$lib/commands.py" && $(stat -c '%u' "$dest") = 0 ]] ||
      fail "Unexpected existing command: $dest"
  fi
done
infra_command=/usr/local/sbin/pfc-infra
if [[ -e "$infra_command" || -L "$infra_command" ]]; then
  [[ -L "$infra_command" && $(readlink "$infra_command") = "$lib/infra-revision.py" &&
     $(stat -c '%u' "$infra_command") = 0 ]] || fail "Unexpected existing command: $infra_command"
fi
publish "$src/operator/infra-revision.py" "$lib/infra-revision.py" 755
[[ -L "$infra_command" ]] || ln -s "$lib/infra-revision.py" "$infra_command"
publish "$src/deploy/release.py" "$lib/release.py" 644
publish "$src/database/provision.sh" "$lib/provision.sh" 644
publish "$src/database/drop.sh" "$lib/drop.sh" 644
publish "$src/operator/commands.py" "$lib/commands.py" 755
for command in pfc-db-create pfc-db-drop pfc-db-migrate pfc-db-seed pfc-db-content                pfc-staging-deploy pfc-production-deploy; do
  dest=/usr/local/sbin/$command
  [[ -L "$dest" ]] || ln -s "$lib/commands.py" "$dest"
done
nginx_dirs "$env"
prometheus_dirs "$env"
if [[ $env = production ]]; then backup_dirs; monitor_dirs; fi
echo "Installed PFC operator commands for $env; no database or service changes."
