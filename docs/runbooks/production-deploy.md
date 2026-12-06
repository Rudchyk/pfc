# Production deployment runbook

This runbook covers first-host provisioning for the PFC Web reference on an approved shared Linux/amd64 host. It is not a release installer. See the [production plan](../plans/production.md) and [operator README](../../README.md#серверні-середовища-systemd-service-web) for the runtime contract.

## 1. Preconditions and environment allocation

- Confirm the target host, operator access, trusted Git revision, free ports, and Node version from `.nvmrc` at `/usr/bin/node`. The host must use systemd as PID 1.
- Confirm port allocation against active listeners, socket units, reserved ports and existing service configuration. Absence of a listener alone is not sufficient.
- Use staging first. Both environments run the same eventual application artifact with `NODE_ENV=production`, but have independent configuration, identities, release pointers and databases.
- Staging does not require the regular production backup schedule or backup alerts. Migration safety still applies.

Reference allocation (confirm on each target host):

| Environment | Web port | Runtime identity     | Database      |
| ----------- | -------- | -------------------- | ------------- |
| Staging     | 7101     | `pfc-web-staging`    | `pfc_staging` |
| Production  | 7100     | `pfc-web-production` | `pfc_prod`    |

Read-only inventory on the target:

```bash
hostname
uname -sm
cat /proc/1/comm
/usr/bin/node --version
sudo ss -ltnp
sudo systemctl list-sockets --all --no-pager
cat /proc/sys/net/ipv4/ip_local_port_range
cat /proc/sys/net/ipv4/ip_local_reserved_ports
sudo systemctl --failed --no-pager
```

## 2. Deliver the initial bootstrap

On the operator's trusted checkout, select the exact reviewed commit, not the current working tree. Replace the revision placeholder before running. Export only the infrastructure files and runtime pin.

```bash
revision='<approved-commit-sha>'
archive="../pfc-infra-${revision:0:12}.tar.gz"
test ! -e "$archive" &&
  git archive --format=tar.gz --output="$archive" "$revision" .nvmrc infra &&
  tar -tzf "$archive" &&
  sha256sum "$archive"
```

Confirm the archive contains only `.nvmrc` and the approved `infra/` contents. Record its SHA-256 through a trusted channel. Do not copy the source checkout, credentials or local env files.

Create a private delivery directory through the approved SSH connection (example alias `shared`):

```bash
ssh shared 'umask 077; mktemp -d "$HOME/pfc-bootstrap.XXXXXX"'
```

Copy the archive to the returned directory using SCP. Replace the path with the actual returned path:

```bash
scp "$archive" "shared:<private-delivery-directory>/"
```

On the target host, enter the delivery directory and verify the expected hash before extracting:

```bash
cd "<private-delivery-directory>"
printf '%s  %s\n' '<expected-sha256>' '<archive-filename>' | sha256sum -c -
```

Only if verification returns OK, extract the archive with `tar -xzf "<archive-filename>"`. Execute only reviewed files from this trusted delivery directory.

## 3. Provision staging, then production

From the extracted directory:

```bash
sudo bash infra/bootstrap.sh --environment=staging --app=web --port=7101 --check
```

Inspect the result; on failure stop and resolve the reported conflict. With installation authorization:

```bash
sudo bash infra/bootstrap.sh --environment=staging --app=web --port=7101 --apply
```

Verify staging using section 4 before performing the corresponding production check and approved apply. While staging exists and before production provisioning, verify that a production check with staging port 7101 is rejected:

```bash
sudo bash infra/bootstrap.sh --environment=production --app=web --port=7101 --check
```

Expect the specific port-allocation refusal, not a successful check. Then check the correct production port:

```bash
sudo bash infra/bootstrap.sh --environment=production --app=web --port=7100 --check
```

Run apply only after a successful check and explicit authorization:

```bash
sudo bash infra/bootstrap.sh --environment=production --app=web --port=7100 --apply
```

The installer does not modify the shared Node runtime, configure Nginx, open ports, create a database, install an application release, create a `current` symlink, reload systemd, enable or start services. It is only for initial provisioning; drift or an existing active release must be handled through the applicable revision/deployment workflow.

## 4. Verify provisioning

Execute for each installed environment, setting `target` to the environment being verified.

```bash
target=staging
getent passwd "pfc-web-$target"
getent group "pfc-web-$target"
id "pfc-web-$target"
sudo find "/srv/pfc/$target" -printf '%M %u:%g %p\n'
sudo stat -c '%a %U:%G %n' \
  "/etc/systemd/system/pfc-web-$target.service" \
  "/usr/local/libexec/pfc/$target/web-preflight.mjs"
sudo systemd-analyze verify "/etc/systemd/system/pfc-web-$target.service"
```

Expect a dedicated non-root identity, no supplementary groups, home `/nonexistent`, shell `/usr/sbin/nologin`, and the following root-owned layout:

| Path relative to `/srv/pfc/<environment>/` | Mode |
| ------------------------------------------ | ---- |
| `apps/web/releases/`                       | 0755 |
| `infra/revisions/`                         | 0755 |
| `shared/data/web/`                         | 0755 |
| `shared/config/`                           | 0700 |
| `shared/config/web.env`                    | 0600 |

The installed unit and guard are root:root 0644. Neither runtime identity may read the private config file directly; systemd loads it at service start. No writable runtime data path is granted by this bootstrap.

For initial provisioning only, verify idempotency by comparing identities, managed file content, inode, mode, ownership and modification times before and after an identical approved apply. Do not repeat apply after release activation. Test cross-environment port allocation before production provisioning by running a production check with the staging port; expect rejection. Do not temporarily change a real service or port to manufacture a conflict.

After both environments are provisioned, verify the cross-environment configuration read restrictions:

```bash
for user in pfc-web-staging pfc-web-production; do
  for target in staging production; do
    if sudo -u "$user" test -r "/srv/pfc/$target/shared/config/web.env"; then
      echo "FAIL: $user can read $target config"
    else
      echo "PASS: $user cannot read $target config"
    fi
  done
done
```

Expect four PASS results. Verify the unit files and guard copies match the trusted extracted files (from the delivery directory):

```bash
for target in staging production; do
  sudo cmp "infra/systemd/pfc-web-$target.service" "/etc/systemd/system/pfc-web-$target.service"
  sudo cmp infra/systemd/web-preflight.mjs "/usr/local/libexec/pfc/$target/web-preflight.mjs"
done
```

Test the installed guard under the corresponding runtime account with synthetic environment variables only. It validates configuration without opening a database connection:

```bash
sudo -u pfc-web-staging env -i NODE_ENV=production HOSTNAME=127.0.0.1 PORT=7101 \
  DATABASE_URL=postgresql://qa:fake@127.0.0.1/pfc_staging \
  /usr/bin/node /usr/local/libexec/pfc/staging/web-preflight.mjs staging
```

Expect exit 0. Repeat with the other environment's identity, port, database and guard argument. For each guard, remove the URL, use the other environment's database, set `SMOKE_MODE=true`, or use `HOSTNAME=0.0.0.0` in separate invocations; each must return exit 78. Use only fake credentials and never print the private runtime file.

Final bootstrap state:

```bash
sudo systemctl show pfc-web-staging.service pfc-web-production.service \
  -p Id -p LoadState -p ActiveState -p UnitFileState
sudo ss -H -ltn | awk '$4 ~ /:710[01]$/'
sudo systemctl --failed --no-pager
```

Expect loaded, inactive and disabled units, no listeners for these allocated ports, and no new failed units compared with the initial inventory. This establishes host provisioning readiness, not application health.

## 5. Handoff to deployment

Keep these services disabled and inactive until the separately approved database and runtime configuration, verified Linux release delivery, activation and lifecycle checks are ready. Do not use this bootstrap to overwrite an installed revision.

- #54: verified artifact delivery and activation, actual systemd start/stop/restart, loopback HTTP health and journal checks, rollback.
- #55: infrastructure revision packaging, installation and rollback, drift handling.
- #56: optional CD integration with the canonical commands.

Promote the same verified release from staging to production without rebuilding on the target. Follow the operator README and the corresponding approved workflow for the next stage.
