# Production Nginx reverse proxy (#38)

This reference publishes `https://viking-r.pp.ua` through the existing Shared
Nginx service to the production web runtime at `127.0.0.1:7100`. Staging
(`127.0.0.1:7101`) remains private and may be stopped. No `www` or staging
hostname is enabled by this scope.

## Prerequisites and ownership

- Shared Nginx (observed 1.24.0), existing default-deny vhost, globally trusted
  Cloudflare IP ranges and `CF-Connecting-IP` real-IP processing; verify
  `nginx -t` and the `sites-enabled` inclusion before install.
- Cloudflare DNS proxied record for the exact domain pointing to the approved
  Shared public origin; confirm the actual record in Cloudflare (public DNS
  answers contain edge IPs, not the origin). TLS mode Full (strict). Do not
  change shared firewall or default vhost from a project deployment.
- Origin CA certificate covers the hostname and is unexpired; the matching
  private key stays on Shared, never in Git or a delivery archive. The fixed
  paths are `/etc/ssl/cloudflare/viking-r-pp-ua/origin.pem` (root-owned 0644)
  and `/etc/ssl/cloudflare/viking-r-pp-ua/origin.key` (root-owned 0600).
  Generate the key/CSR on the host, issue the certificate in Cloudflare and
  verify hostname, dates and matching public key before installing the vhost.
- Existing production runtime is active and ready. No application rebuild,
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
starts a synthetic upstream and disposable Nginx on loopback-only ephemeral
ports with a temporary self-signed certificate. It never uses production
credentials, configured Nginx, real app data or sudo. Extract the verified infra delivery as an unprivileged operator on Shared
and run the included rehearsal before upgrading the anchor or installing the vhost:

```bash
python3 -B payload/infra/nginx/verify-proxy.py
```

The rehearsal checks syntax, canonical redirect, public routing, forwarded
headers, technical and file-access denial, asset passthrough and upstream
failure. Production acceptance still requires the actual loaded vhost
and verified running release.

## Shared: one-time trust anchor extension

Only for hosts already using the #66 installer. Fresh installs follow
[server infrastructure bootstrap](server-infrastructure.md), which also
initializes the Nginx scope for production.

Use the exact directory and SHA-256 returned by Work for the reviewed
Nginx-capable artifact. Verify before extracting or executing any privileged
code. The upgrade accepts only the known installed #66 anchor digest or
identical new anchor bytes, validates Python syntax, acquires the existing
infra lock and creates the independent Nginx revision directory. It does
not modify existing stored revisions, units, database or Nginx config.
The old archive format remains readable.

```bash
cd '<directory-from-Work>'
echo '<SHA-256-from-Work>  infra.tar.gz' | sha256sum -c - &&
  mkdir -m 700 payload &&
  tar -xzf infra.tar.gz -C payload &&
  python3 -B payload/infra/nginx/verify-proxy.py &&
  sudo bash payload/infra/operator/install.sh --upgrade-nginx

sudo pfc-infra status --scope=nginx
sudo pfc-infra status --environment=staging
sudo pfc-infra status --environment=production
sudo pfc-infra status --scope=operator
```

Do not rerun the general operator bootstrap against a tracked installation
to replace the anchor. Review and verify this one-time extension separately.

## Shared: check, install, inspect

```bash
sudo pfc-infra install --scope=nginx --sha256='<SHA-256-from-Work>' --check
sudo pfc-infra install --scope=nginx --sha256='<SHA-256-from-Work>'
sudo pfc-infra status --scope=nginx
sudo nginx -t
```

The installer owns one regular root-owned file
`/etc/nginx/sites-enabled/pfc-production.conf`. No separate symlink is needed.
It refuses an existing unmanaged file or an already configured exact
hostname. It validates the candidate with actual origin TLS material and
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

From a client using the approved public DNS, verify the redirect and actual
web release through Cloudflare:

```bash
curl -sSI --max-time 15 http://viking-r.pp.ua/
curl -fsS --max-time 15 https://viking-r.pp.ua/ -o /dev/null
curl -fsS --max-time 15 https://viking-r.pp.ua/demo -o /dev/null

for path in /api/health/live /api/health/ready /api/version /api/metrics /metrics /.env; do
  printf '%s ' "$path"
  curl -sS --max-time 15 -o /dev/null -w '%{http_code}\n' "https://viking-r.pp.ua$path"
done
```

Expect canonical HTTPS redirect, 200 public pages, 404 private paths and
successful internal health/version. Cloudflare's edge certificate is publicly
trusted; the Origin CA certificate is intended for the Cloudflare-to-origin
connection. Do not disable origin TLS verification or alter unrelated vhosts
to work around a DNS or connectivity problem. Verify no external listener
exists for 7100/7101 and no new failed units. Record actual acceptance in #38.

## Rollback and disable

For a previously stored Nginx revision:

```bash
sudo pfc-infra rollback --scope=nginx --revision='<full-stored-revision>' --check
sudo pfc-infra rollback --scope=nginx --revision='<full-stored-revision>'
```

To return to the state before the first installation, or intentionally remove
public ingress while preserving immutable revision history:

```bash
sudo pfc-infra disable --scope=nginx --check
sudo pfc-infra disable --scope=nginx
```

When a pending operation exists, use `sudo pfc-infra recover --scope=nginx`.
After each rollback/disable/recovery, inspect status and validate Nginx.
Reload only after separate approval, then verify the expected public and
private routes. The application, database and TLS files are not changed by
these operations.
