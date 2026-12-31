# Server infrastructure revisions (#66, absorbed #55)

Application, DB toolkit and infrastructure delivery use one SSH transport.
Infrastructure is reviewed privileged configuration/code, not an application
release. Keep all credentials, datasets, logs, backups and runtime state out
of the archive. Host-wide PostgreSQL, Nginx and OS settings remain outside PFC
ownership.

## Work: deliver a committed revision

```bash
pnpm deliver:infra
# Optional explicit host and full Git SHA:
pnpm deliver:infra --host=shared --revision='<full-Git-SHA>'
```

No separate build, manual Git archive or SCP is required. The default is the
committed HEAD (not the working tree); review the commit before delivery.
The publisher allowlists the exact sources, includes a manifest with the
revision, scope, target paths, modes and per-file SHA-256, and publishes the
archive plus delivery receipt in the private SSH account directory. It reports
the full Git SHA, archive SHA-256 and remote directory. Delivery neither
installs nor restarts anything. Pin the full Git SHA when needed.

## First trusted bootstrap only

If the host does not already have the trusted `pfc-infra` installer, transfer
using the command above. On the approved host, as the SSH operator, navigate
to the directory returned by Work and compare the digest with Work's output:

```bash
cd '<returned-directory>'
echo '<SHA-256-from-Work>  infra.tar.gz' | sha256sum -c -
```

Only after the independent digest matches and the exact Git revision is
reviewed and authorized for root use, extract as the unprivileged operator
into a new directory. Never run root-installed code from an unverified
delivery or trust a receipt by itself.

```bash
mkdir payload
tar -xzf infra.tar.gz -C payload
```

If the environment is not yet bootstrapped, use the approved initial
`infra/bootstrap.sh` procedure in the [production deployment runbook](production-deploy.md)
from the verified payload. The installer below expects existing systemd
bootstrap prerequisites; it does not create or enable a web service.

```bash
sudo bash payload/infra/operator/install.sh --environment=staging
sudo pfc-infra --help
```

The initial trusted installer creates the DB operating account and directories
for staging, installs shared operator commands and the fixed-allowlist
`pfc-infra` trust anchor. It does not create a database, enable logins or
start services. The anchor is updated only by a separate reviewed/bootstrap
procedure; ordinary infra installs do not replace it from an upload.
Do not reuse bootstrap to overwrite an already tracked revision.

## Adopt and operate independent scopes

In subsequent commands substitute the exact full SHA-256 printed on Work.
This explicit checksum is the approval of the delivered privileged bytes;
the upload receipt alone is not proof of provenance. Select a full Git
`--revision` if several deliveries exist. The installed tool selects the
newest matching published infra artifact by default, and fails if its checksum
does not match the approved one.

Staging and production own their own unit and preflight guard. The shared
operator commands have a separate host-wide scope, so a staging update
does not overwrite production configuration or shared operator code.

First register the existing staging files and shared operator code (adoption
requires an exact byte/mode match; no silent overwrite):

```bash
sudo pfc-infra install --environment=staging --sha256='<SHA-256-from-Work>' --check
sudo pfc-infra install --environment=staging --sha256='<SHA-256-from-Work>'
sudo pfc-infra install --scope=operator --sha256='<SHA-256-from-Work>' --check
sudo pfc-infra install --scope=operator --sha256='<SHA-256-from-Work>'
```

For later revisions use the same commands after delivery, selecting only
the scopes approved for change. For production substitute
`--environment=production` only after explicit production approval.

```bash
sudo pfc-infra status --environment=staging
sudo pfc-infra status --scope=operator
```

The result is JSON. Status distinguishes the stored current revision,
actual installed-file matches, pending transactions, effective unit identity,
and systemd's NeedDaemonReload. Active services always require a conservative
restart review; changed unit files require a daemon reload. No reload, restart,
enable, app rebuild, app activation, or DB operation is performed implicitly.
The low-level application installer refuses activation until systemd has
loaded the approved unit. Schedule any reload/restart explicitly with the
operator, and verify readiness and version afterwards.

## Rollback and interrupted installation

Every scope retains immutable, checksummed archives under its own root:
`/srv/pfc/<environment>/infra/revisions/` or
`/usr/local/libexec/pfc/infra-operator/revisions/`. A current record points
to the installed revision. Unknown installed bytes, ownership/mode changes or
symlinks block updates; inspect drift rather than rewriting manually.

```bash
sudo pfc-infra rollback --environment=staging --revision='<stored-full-Git-SHA>' --check
sudo pfc-infra rollback --environment=staging --revision='<stored-full-Git-SHA>'
sudo pfc-infra recover --environment=staging
```

Rollback validates the explicitly selected stored revision and restores only
allowlisted files. Failed updates attempt to restore the preceding bytes;
a persistent pending record blocks normal operations if recovery has not
completed. Recovery refuses unknown drift and never rolls back DB contents.
Use `--scope=operator` for shared-tool recovery. Do not manually edit current
or pending records. Check and resolve systemd state after rollback or recovery.

## Extension boundary

The current reference owns Web systemd units/preflight, DB/operator
tooling and the separate Nginx scope (#38). See the [Nginx runbook](server-nginx.md)
for the one-time trust-anchor extension, first install, validation and disable.
Stored pre-Nginx archives remain readable for staging, production and operator;
they cannot install or roll back the Nginx scope. The independently trusted
server allowlist and publisher manifest must be extended together when backups
(#40), metrics (#41) or
other project-owned components are implemented. No arbitrary uploaded target
path or script is accepted; new privileged components need their own reviewed
validation and recovery contract.

## Backup extension (#40)

The independent `backup` scope manages the project backup/restore operator entry points and production systemd timer/service. The existing Nginx-aware trusted installer (including the first #40 backup anchor) can be extended with `--upgrade-backup` from a verified archive. On an already installed host, adopt the compatible operator revision using `pfc-infra install --scope=operator` before installing backup or web infrastructure. Pure infrastructure maintenance does not require the Node runtime; application and DB operations enforce stable Node >=24.23.0 <25. No installer modifies the shared Node package. Installation does not run or enable backups. See [server backup runbook](server-backup.md) for the separate approval, toolkit pin and scheduling workflow.

Prometheus has an independent project-owned fragment scope. See the [server Prometheus runbook](server-prometheus.md) for installation, validation, explicit reload and removal.

## Independent component/environment lifecycle (#110)

Each application environment (`staging` or `production`) is independently
installable and removable. Staging is optional and must never be provisioned
merely because production is installed; an absent environment is distinct
from an installed-but-stopped on-demand staging environment.

On hosts already running the `#103` backup-monitoring trust anchor, perform the
one-time trust-anchor extension from a verified delivery before migrating or
uninstalling:

```bash
sudo bash payload/infra/operator/install.sh --upgrade-independent-lifecycle
```

To migrate existing combined Nginx and Prometheus configurations without
dropping an installed peer or creating duplicate targets (and without
creating staging when staging is absent):

```bash
sudo pfc-infra migrate --scope=nginx --sha256='<SHA-256-from-Work>' --check
sudo pfc-infra migrate --scope=nginx --sha256='<SHA-256-from-Work>'
sudo pfc-infra migrate --scope=prometheus --sha256='<SHA-256-from-Work>' --check
sudo pfc-infra migrate --scope=prometheus --sha256='<SHA-256-from-Work>'
```

`--check` is nonmutating and creates no lock files. Staging is included in
migration only when actual staging installation evidence exists. Validate
shared configs (`sudo nginx -t`, `sudo promtool check config /etc/prometheus/prometheus.yml`)
and reload each service only after separate approval.

Symmetric `web` application uninstall is deferred until `#109` archive and
recovery acceptance. Environment-scoped ingress and Prometheus scopes can be
disabled independently via `pfc-infra disable --scope=nginx|prometheus --environment=...`.

### Controlled lifecycle-fixes trust-anchor upgrade

For an existing host on the reviewed independent-lifecycle baseline `5a1e5cf7ebb4d13984c13a0b49b1afdcacdedf40`, verify the delivered archive digest and source against the accepted revision first. After owner approval, use the dedicated mode:

```bash
sudo bash payload/infra/operator/install.sh --upgrade-lifecycle-fixes
sudo pfc-infra status --scope=nginx --environment=staging
sudo pfc-infra status --scope=nginx --environment=production
sudo pfc-infra status --scope=prometheus --environment=staging
sudo pfc-infra status --scope=prometheus --environment=production
```

This path pins the baseline and candidate trust-anchor SHA-256 values, acquires the global infra lock, refuses pending operations and unsafe paths, and atomically replaces only the trusted anchor. Repeating it with the same verified candidate is safe. It does not initialize absent environment/component directories, modify installed revisions, services, Web pointers, databases or live configuration. Existing historical upgrade modes retain their original eligibility requirements. A clean absent scope has `revision: null`, `drift: false`, `pending: null` and exit 0; do not interpret drift or pending recovery as absence. The commands above are verification after separate approval, not permission to deploy or reload anything.

## Alloy extension (#126)

The independent `alloy` scope requires explicit `--environment=staging|production`.
It reuses the committed infrastructure artifact, trusted manifest, protected
revision store, preview/status, rollback and recovery. First extend an existing
accepted #110.7 anchor with the reviewed `--upgrade-alloy` path; existing
environments are not initialized by the upgrade. The selected Alloy scope
creates its own revision store only on approved first install. Neither a
preview nor an installer apply implicitly reloads the shared collector.
See the [server Alloy runbook](server-alloy.md) for shared lock, pending
activation/recovery, exact owner approval gates and staging acceptance.
