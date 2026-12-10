# Production deployment runbook

> Infrastructure delivery and revision installation are described in the
> [server infrastructure runbook](server-infrastructure.md). Existing bootstrap
> commands below remain the initial host-prerequisite workflow.
>
> The installed operator interface in [server database runbook](server-database.md)
> is the normal interactive path for initial deployment and updates with no pending
> migrations. The explicit installer commands below remain the low-level
> recovery and diagnostic interface. Do not run both workflows for one deployment.

This runbook covers first-host provisioning for the PFC Web reference on an approved shared Linux/amd64 host. It is not a release installer. See the [production plan](../plans/production.md) and [operator README](../../README.md#серверні-середовища-systemd-service-web) for the runtime contract.

## 1. Preconditions and environment allocation

- Confirm the target host, operator access, trusted Git revision, free ports, and stable Node >=24.23.0 <25 at `/usr/bin/node` (the build/smoke pin is `.nvmrc`). The host must use systemd as PID 1.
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

## 6. Install the trusted release tool (#54)

The initial bootstrap and release tool are separate. On a compatible approved Linux/amd64 host, verify Python >= 3.10, glibc >= 2.36, stable Node >=24.23.0 <25, systemd, and iproute2 (`ss`). The first installation uses a separately reviewed committed infrastructure archive, following section 2. The application archive is not a source of privileged code.

From the verified infrastructure delivery directory, install the tool once:

```bash
python3 --version
sudo test ! -e /usr/local/libexec/pfc/release.py &&
  sudo test ! -L /usr/local/libexec/pfc/release.py &&
  sudo install -o root -g root -m 0644 infra/deploy/release.py /usr/local/libexec/pfc/release.py
sudo cmp infra/deploy/release.py /usr/local/libexec/pfc/release.py
sudo stat -c '%a %U:%G %n' /usr/local/libexec/pfc/release.py
```

Do not overwrite an existing installed tool. Independent infra revision installation/update is #55. The tool does not require Git, pnpm, Docker, pip dependencies or an infra checkout on the target.

## 7. Deliver and install an exact application release

On the trusted workstation, confirm the target SSH host and host key before starting. SSH needs noninteractive key-based authentication; delivery never invokes sudo. Manual delivery defaults to the newest published, verified web release and the project-configured host in `delivery.config.json` (`shared` for PFC). Override app, target and release explicitly as needed; pin the release for automation. Transport is environment-neutral; staging/production are selected only at installation/activation.

```bash
pnpm deliver
# Or explicitly pin an older published release and/or override the target:
pnpm deliver --app=web --host=shared --release='<exact-release-id>'
# Direct address, no SSH alias necessary:
pnpm deliver --host=192.0.2.10 --user=deploy --port=2222
```

Both delivery commands accept SSH aliases, DNS names and IP addresses. Optional user/port are passed directly to SSH/SCP; an overridden host does not inherit another host’s configured user/port. If omitted, OpenSSH resolves them. Keep keys and authentication in SSH configuration/agent, not project config. Delivery does not load `.env.local` or runtime credentials. The default storage is `releases/`. If the build used an external release store, explicitly set the same `RELEASES_DIR` in the delivery process environment (for example, `RELEASES_DIR=D:/artifacts/pfc/releases pnpm deliver ...`). Use `pnpm --silent deliver` with explicit app, host and release for JSON-only stdout in automation. If the newest canonical release is ambiguous or invalid, delivery fails before SSH without falling back to an older release.

In Git Bash on Windows, use a consistent OpenSSH client/agent family. Check `type -a ssh scp ssh-agent ssh-add`; aliases pointing to Windows OpenSSH can conflict with the Git Bash agent. For a passphrase-protected key, use the Git Bash binaries and verify batch access before delivery (replace the key path and target with the approved values):

```bash
eval "$(/usr/bin/ssh-agent -s)"
/usr/bin/ssh-add "$HOME/.ssh/id_ed25519_shared"
/usr/bin/ssh -o BatchMode=yes -o StrictHostKeyChecking=yes shared hostname
```

Keep the private key passphrase and host-key verification enabled. The Node transport resolves executables through the process environment rather than interactive shell aliases. Use the same SSH implementation on its PATH.

The command validates the local sidecar and full revision before creating a private remote delivery directory, copies only the archive and prints JSON with the exact release, revision, independently trusted SHA-256 and archive path. Record these values on the trusted workstation. No remote service or release pointer is changed.

On the approved host, replace all placeholders with the values from that trusted output (do not derive the expected digest from the uploaded file):

```bash
release='<exact-release-id>'
revision='<full-commit-sha>'
digest='<expected-sha256>'
archive='<private-delivery-directory>/web-standalone.tar.gz'

sudo /usr/bin/python3 -I /usr/local/libexec/pfc/release.py install \
  --host=shared --environment=staging --app=web \
  --release="$release" --revision="$revision" --sha256="$digest" < "$archive"
```

The shell opens the upload as the operator, not root. The installed tool hashes a private copy, validates the archive paths, links, embedded identity and application layout, and publishes a root-owned read-only release atomically. A same-identity, same-digest re-delivery is idempotent; a corrupted or conflicting artifact is rejected. The archive is bounded to 512 MiB compressed, 2 GiB expanded and 100,000 entries. The tool does not prune releases or start the service. A process-level per-application/environment lock rejects overlapping operations.

## 8. Activate and inspect

Only after separate approval of staging database provisioning, schema compatibility (including the prior release if applicable), runtime configuration, and startup, validate the installed unit and load it:

```bash
sudo systemd-analyze verify /etc/systemd/system/pfc-web-staging.service
sudo systemctl daemon-reload
sudo /usr/bin/python3 -I /usr/local/libexec/pfc/release.py activate \
  --host=shared --environment=staging --app=web --release="$release" --confirm-compatible
```

The compatibility flag attests operator approval of database/schema compatibility; it does not check, migrate, restore or provision the database. Activation checks the selected port matches the approved allocation (staging 7101, production 7100), switches only the app's relative `current` symlink, restarts its unit and waits for the intended PID, user/group, cwd, loopback socket and all three HTTP endpoints. A database outage does not restart the process by itself. A prior healthy, compatible release is automatically restored and verified when activation fails. If no such release exists or restoration fails, the tool stops the service and removes its active pointer. The failed activation returns nonzero even after successful restoration. If recovery cannot finish, the pending operation remains visible; do not manually change the pointer.

```bash
sudo /usr/bin/python3 -I /usr/local/libexec/pfc/release.py status \
  --host=shared --environment=staging --app=web
sudo systemctl show pfc-web-staging.service -p MainPID -p User -p Group -p WorkingDirectory -p Restart -p TimeoutStopUSec
sudo ss -H -ltnp 'sport = :7101'
curl --fail --max-time 5 http://127.0.0.1:7101/api/health/live
curl --fail --max-time 5 http://127.0.0.1:7101/api/health/ready
curl --fail --max-time 5 http://127.0.0.1:7101/api/version
sudo journalctl -u pfc-web-staging.service -n 50 --no-pager
```

Status reports selected identity, actual process release (from cwd), reported HTTP identity, effective service state, health and any interrupted operation as JSON. Missing or unverified process/HTTP identity is reported as null. It performs live readiness checks when a release is selected, so only use against an approved environment. Success of the status command itself does not mean the service is healthy; inspect `healthy` and `pending`. Check actual stop, start and restart separately on staging, without changing the pointer. Compare process identity, cwd, listener, journal and endpoints after each start. Verify stop within the unit's configured timeout and that the port is no longer listening. A deliberate stop must report `ActiveState=inactive` and `Result=success`. Next.js can exit with status 143 after SIGTERM; the canonical units accept this status via `SuccessExitStatus=143` while retaining `Restart=on-failure`. After installing a changed unit revision, run `sudo systemctl daemon-reload` before testing lifecycle operations; this does not restart running services. Do not enable at boot without separate acceptance.

## 9. Rollback and interruption recovery

Select an already installed, explicitly approved compatible release:

```bash
sudo /usr/bin/python3 -I /usr/local/libexec/pfc/release.py rollback \
  --host=shared --environment=staging --app=web \
  --release='<previous-installed-release-id>' --confirm-compatible
```

Rollback uses the same locked activation/health checks. If a failed or interrupted operation leaves a pending record, inspect status and confirm the saved previous target remains compatible before requesting recovery:

```bash
sudo /usr/bin/python3 -I /usr/local/libexec/pfc/release.py recover \
  --host=shared --environment=staging --app=web --confirm-compatible
```

If the previous release is not compatible, use `recover --stop` instead of `--confirm-compatible` (same explicit host/environment/app). This stops the service without restoring a release. Recovery otherwise restores the recorded previous healthy release or stops and clears the pointer. For a cold staging activation, the journal records the previous stopped state; recovery restores that selected pointer and leaves the service inactive (`restored-stopped`). The cold path is permitted only for a cleanly stopped staging service with no listener; failed/transitional states are not treated as cold. Successful staging activation leaves the selected release running, even when deploying the same release from cold. Production's previous-release health requirement is unchanged. Check the returned outcome and status. It never rolls back the database. No automatic pruning, no remote rebuild, no implicit production promotion. Production requires separate authorization and the same verified archive after staging acceptance. Use `--environment=production` and its own runtime credentials and service; do not reuse the staging env file.

## 10. Isolated verification and interface

The workstation transport and all ordinary project checks are DB-free. On Linux, the separately runnable Python suite uses temporary directories, synthetic archives and mocked systemd operations:

```bash
python3 -B -m unittest discover -s infra/deploy -v
```

The CLI interfaces are noninteractive (except operator-managed sudo authentication). For automation, use an independently approved narrowly scoped privileged execution identity; no passwordless sudo or CD credentials are configured here. JSON on stdout identifies successful operation results; failure exits nonzero with an error. CLI argument errors use exit 2. Transport uses the configured SSH host alias and strict host-key checking. No environment/app is inferred; unknown apps are rejected. Extend the app registry with its own artifact, service and health contracts when a new application is implemented.

## Separate database lifecycle (#66)

Provisioning, DB toolkit delivery, plan confirmation and runtime privileges are defined in [server database runbook](server-database.md). Web activation requires a separately approved compatible database; it never runs migrations itself.
