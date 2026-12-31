# PFC Nginx reverse proxy (#38)

This reference publishes two explicit environment subdomains through the
existing Shared Nginx service:

| Environment | Hostname                     | Upstream         |
| ----------- | ---------------------------- | ---------------- |
| Production  | `pfc.viking-r.pp.ua`         | `127.0.0.1:7100` |
| Staging     | `pfc-staging.viking-r.pp.ua` | `127.0.0.1:7101` |

The sandbox apex `viking-r.pp.ua`, `www` and all other names remain outside
PFC ownership. Staging is publicly routed, not implicitly authenticated;
keep its runtime disabled by default and start it only when needed. When
stopped, its hostname returns non-cacheable HTTP 503; production is unaffected.
Do not load sensitive data into this reference staging environment.

## Prerequisites and ownership

- Shared Nginx (observed 1.24.0), existing default-deny vhost, globally trusted
  Cloudflare IP ranges and `CF-Connecting-IP` real-IP processing; verify
  `nginx -t` and the `sites-enabled` inclusion before install.
- Cloudflare DNS proxied A records named `pfc` and `pfc-staging` pointing to the approved
  Shared public origin; confirm the actual record in Cloudflare (public DNS
  answers contain edge IPs, not the origin). TLS mode Full (strict). Do not
  change shared firewall, apex DNS or default vhost from a project deployment.
- Origin CA certificate covers both hostnames and is unexpired; the matching
  private key stays on Shared, never in Git or a delivery archive. The fixed
  paths are `/etc/ssl/cloudflare/viking-r-pp-ua/origin.pem` (root-owned 0644)
  and `/etc/ssl/cloudflare/viking-r-pp-ua/origin.key` (root-owned 0600).
  Generate the key/CSR on the host, issue the certificate in Cloudflare and
  verify both hostnames, dates and matching public key before installing the vhost.
- The selected Web environment is installed (staging-only is supported). No application rebuild,
  database operation, or application restart is necessary.
- Keep global Nginx policy, log rotation and Cloudflare trust configuration in
  shared infrastructure. PFC owns only its vhost and dedicated access/error
  log names. Do not add project-specific real-IP ranges or global zones.

## Work: isolated check and delivery

Run the ordinary quality gate and the isolated Python installer tests:

```bash
pnpm check
python3 -B -m unittest discover -s infra/operator -v
pnpm deliver:infra
```

The proxy rehearsal requires Nginx and OpenSSL on a Linux test machine. It
starts two synthetic upstreams and disposable Nginx on loopback-only ephemeral
ports with a temporary self-signed certificate. It never uses production
credentials, configured Nginx, real app data or sudo. Extract the verified infra delivery as an unprivileged operator on Shared
and run the included rehearsal before upgrading the anchor or installing the vhost:

```bash
python3 -B payload/infra/nginx/verify-proxy.py
```

The rehearsal checks syntax, canonical redirect, public routing, forwarded
headers, technical and file-access denial, asset passthrough and upstream
failure, environment isolation and apex exclusion. Production acceptance still requires the actual loaded vhost
and verified running release.

## Shared: one-time trust anchor extension

Only for hosts already using the #66 installer or the superseded initial #38 anchor. Fresh installs follow
[server infrastructure bootstrap](server-infrastructure.md), which also
initializes the Nginx scope only for the selected environment on a fresh installation.

Use the exact directory and SHA-256 returned by Work for the reviewed
Nginx-capable artifact. Verify before extracting or executing any privileged
code. The upgrade accepts only the known installed #66 or initial #38 anchor digest or
identical new anchor bytes, validates Python syntax, acquires the existing
infra lock and creates the independent Nginx revision directory. It does
not modify existing stored revisions, units, database or Nginx config.
The old archive format remains readable. The initial apex configuration is
superseded and can no longer be installed or rolled back by the new anchor.

If the initial #38 apex vhost was already installed, withdraw it using the
existing trusted command **before** the anchor upgrade. Verify the exact
managed file in the plan, then apply and explicitly reload Nginx:

```bash
sudo pfc-infra disable --scope=nginx --check
sudo pfc-infra disable --scope=nginx
sudo nginx -t && sudo systemctl reload nginx
sudo pfc-infra status --scope=nginx --environment=production
```

Expect no active Nginx revision and no drift. Preserve all stored revisions;
do not delete the root DNS record or modify another site's configuration.

```bash
cd '<directory-from-Work>'
echo '<SHA-256-from-Work>  infra.tar.gz' | sha256sum -c - &&
  mkdir -m 700 payload &&
  tar -xzf infra.tar.gz -C payload &&
  python3 -B payload/infra/nginx/verify-proxy.py &&
  sudo bash payload/infra/operator/install.sh --upgrade-nginx

sudo pfc-infra status --scope=nginx --environment=production
sudo pfc-infra status --environment=staging
sudo pfc-infra status --environment=production
sudo pfc-infra status --scope=operator
```

Do not rerun the general operator bootstrap against a tracked installation
to replace the anchor. Review and verify this one-time extension separately.

## Shared: check, install, inspect

Nginx vhosts are environment-scoped:

- `--scope=nginx --environment=production` manages `/etc/nginx/sites-enabled/pfc-production.conf` (`pfc.viking-r.pp.ua` -> `127.0.0.1:7100`).
- `--scope=nginx --environment=staging` manages `/etc/nginx/sites-enabled/pfc-staging.conf` (`pfc-staging.viking-r.pp.ua` -> `127.0.0.1:7101`).

On hosts with a legacy combined `/etc/nginx/sites-enabled/pfc-production.conf`,
run `sudo pfc-infra migrate --scope=nginx --sha256='<SHA-256-from-Work>' --check`
and apply before per-environment operations.

```bash
sudo pfc-infra install --scope=nginx --environment=production --sha256='<SHA-256-from-Work>' --check
sudo pfc-infra install --scope=nginx --environment=production --sha256='<SHA-256-from-Work>'
sudo pfc-infra status --scope=nginx --environment=production
sudo nginx -t
```

Each environment scope owns one regular root-owned file containing only its
own vhost as an atomic revision. No separate symlink is needed.
It refuses an existing unmanaged file or an already configured exact
PFC subdomain. It validates the candidate with actual origin TLS material and
validates the combined Shared configuration before committing the revision.
A combined validation failure restores the previous known bytes, or removes
only the newly installed file on first install. An interrupted operation is
recorded for recovery. Do not bypass drift checks.

Status reports on-disk validation and drift; it **cannot** prove the running
workers have loaded the installed revision. An explicit Nginx reload is
required after changed files, and does not restart the PFC web process.

## Shared: explicitly approved activation and verification

After reviewing the install result, separately approve reload:

```bash
sudo nginx -t && sudo systemctl reload nginx
systemctl is-active nginx pfc-web-production.service
curl -fsS http://127.0.0.1:7100/api/health/ready
curl -fsS http://127.0.0.1:7100/api/version
```

Validate both hostnames on the origin before public DNS setup. Use the
existing Origin CA certificate and verify its SAN for both hostnames. For
the local routing diagnostic only, bypass public trust validation with
`-k` and connect directly to loopback (no credentials). Do not use `-k`
for the public acceptance test.

```bash
for host in pfc.viking-r.pp.ua pfc-staging.viking-r.pp.ua; do
  curl -sSI --resolve "$host:80:127.0.0.1" "http://$host/"
  curl -ksS --resolve "$host:443:127.0.0.1" -o /dev/null -w '%{http_code}\n' "https://$host/"
done
```

Create/verify only the two proxied Cloudflare DNS records. From a client
using public DNS and normal TLS validation:

```bash
for host in pfc.viking-r.pp.ua pfc-staging.viking-r.pp.ua; do
  curl -sSI --max-time 15 "http://$host/"
  for path in / /demo /api/health/live /api/health/ready /api/version /api/metrics /metrics /.env; do
    printf '%s %s ' "$host" "$path"
    curl -sS --max-time 15 -o /dev/null -w '%{http_code}\n' "https://$host$path"
  done
done
```

Expect canonical HTTPS redirects, 200 for public pages when each service
is running, 404 private paths regardless of service state, and successful
internal health/version. For staging acceptance, explicitly start
`pfc-web-staging.service`, wait for readiness on port 7101, verify its public
routes and noindex policy, then stop it again. Verify staging returns 503
with no-store and production remains healthy; keep staging disabled at boot.
Cloudflare's edge certificate is publicly trusted; the Origin CA certificate
is intended for the Cloudflare-to-origin connection. Do not weaken public
TLS or Cloudflare Full (strict), or alter unrelated vhosts to work around
a DNS or connectivity problem. Verify no external listener exists for
7100/7101, no new failed units, and the apex is not claimed by PFC.
Record actual acceptance in #38.

## Rollback and disable

For a previously stored Nginx revision matching the selected environment's approved subdomain (legacy combined and apex revisions are rejected):

```bash
sudo pfc-infra rollback --scope=nginx --environment=production --revision='<full-stored-revision>' --check
sudo pfc-infra rollback --scope=nginx --environment=production --revision='<full-stored-revision>'
```

To return to the state before the first installation, or intentionally remove
public ingress for one environment while preserving immutable revision history:

```bash
sudo pfc-infra disable --scope=nginx --environment=production --check
sudo pfc-infra disable --scope=nginx --environment=production
```

When a pending operation exists, use `sudo pfc-infra recover --scope=nginx --environment=production`.
After each rollback/disable/recovery, inspect status and validate Nginx.
Reload only after separate approval, then verify the expected public and
private routes. The application, database and TLS files are not changed by
these operations.

### Independent staging-only deployment and status

A fresh staging-only host does not require production Web or production Nginx directories. Use `--environment=staging` for the install and status commands. Status for an absent production scope returns `revision: null`, `drift: false`, `pending: null` and exit 0 if no unmanaged production vhost or pending migration exists. Unsafe paths, invalid metadata and unmanaged configuration fail closed; a surviving peer migration checkpoint requires recovery. Status does not create absent scope directories or lock files.

For the reviewed lifecycle baseline, use the [controlled lifecycle-fixes trust-anchor upgrade](server-infrastructure.md#controlled-lifecycle-fixes-trust-anchor-upgrade) before checking absent scopes. This is separate from legacy migration and does not reload Nginx or change installed revisions.
