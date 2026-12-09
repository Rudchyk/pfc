#!/usr/bin/env bash
# Run only from a trusted, reviewed infrastructure checkout/archive.
set -euo pipefail
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
umask 022
fail() { echo "PFC operator installation: $*" >&2; exit 1; }
[[ $EUID = 0 ]] || fail 'Run using sudo'
[[ $# = 1 ]] || fail 'Specify --environment=staging or --environment=production'
case "$1" in
  --environment=staging) env=staging ;;
  --environment=production) env=production ;;
  *) fail 'Unknown environment' ;;
esac
src=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
lib=/usr/local/libexec/pfc
root=/srv/pfc/$env/db
account=pfc-db-$env
protected() {
  [[ -d "$1" && ! -L "$1" && $(stat -c '%u' "$1") = 0 ]] || fail "Untrusted directory: $1"
  local mode
  mode=$(stat -c '%a' "$1")
  (( (8#$mode & 022) == 0 )) || fail "Writable protected directory: $1"
}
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
echo "Installed PFC operator commands for $env; no database or service changes."
