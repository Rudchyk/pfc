# ADR 083: Independent static Astro delivery

- Status: Accepted by the owner on 2026-12-14; implementation and environment acceptance proceed in separate gates.
- Issue: [#83](https://github.com/Rudchyk/pfc/issues/83).

## Context and alternatives

The accepted local Astro reference builds a small, non-indexable website, with no client application runtime, database, admin or external data. The existing production foundation installs an immutable Node.js Web release behind Shared Nginx. Its release identity, SSH transport and staging-to-production promotion are reusable; its standalone entrypoint, service, port, runtime configuration and database contracts are not applicable to Astro.

Considered options:

- Serve the generated static files directly through existing Shared Nginx (selected): no additional running application, listener, service account or database; an independently managed document root and vhost are necessary.
- Run Astro preview or an SSR adapter behind a reverse proxy: adds a process, runtime and operational obligations without a request-time requirement. Preview is a diagnostic tool, not a deployment server.
- Publish Cloudflare Workers Static Assets or Pages: viable for future products, but a different delivery/rollback contract; not the selected Shared reference.
- Mount Astro under an existing Web hostname: couples routing and failure domains, changes the accepted Next.js site, and complicates independent release/cache semantics.

## Decision and ownership

For this reference only, use Shared and separate environment roots and virtual hosts:

| Environment | Hostname                           | Static document root                          |
| ----------- | ---------------------------------- | --------------------------------------------- |
| Staging     | `pfc-astro-staging.viking-r.pp.ua` | `/srv/pfc/staging/apps/astro/current/site`    |
| Production  | `pfc-astro.viking-r.pp.ua`         | `/srv/pfc/production/apps/astro/current/site` |

Cloudflare DNS proxy and Full (strict) TLS are selected; no Worker, Pages deployment, SSR adapter, runtime DB, API, systemd unit or new production port. Both demo environments remain non-indexable and synthetic. Existing Web, database, global Nginx, unrelated hostnames and existing host services are outside the change boundary. PFC owns only its application artifact, deployment contract and Astro vhosts. Provider and origin changes require actual target verification and authorized activation.

## Artifact and delivery contract

- Reuse `pnpm build:linux --app=astro` and the committed-source, pinned dependency, full quality gate and scoped isolated compilation workflow. Keep existing `--app=web`, default Web and DB-toolkit behavior unchanged.
- Publish `releases/astro/<release-id>/astro-static.tar.gz` with SHA-256 sidecar and `revision.txt`. The payload contains `release.json` at its root and `site/` as the only document root. The concrete reference declares all required static files, rejects unexpected files and links, and keeps metadata, source, dependencies, credentials and runtime files out of the document root. No application code runs on the target to install or serve it.
- The separate local artifact runner verifies archive identity/checksum, parses the bounded short-name GNU/USTAR payload without arbitrary extraction, stages the exact allowlisted bytes temporarily and mounts them read-only in a pinned, unprivileged Nginx container on loopback. Its configuration and identity sit outside the document root. It intentionally rejects runtime environment files. Verify actual 404, canonical directory redirects and noindex/no-store headers. Native Astro preview is not proof of release acceptance. Browser/performance checks use the static contract, not the Web database-backed runner. Reuse the canonical release check entry points with explicit Astro selection. Verify actual response bytes against the archive and deny metadata access; run desktop/mobile browser checks and collect a separate Lighthouse baseline before enforcing owner-approved thresholds and transfer budgets. The actual Work baseline was collected on 2026-12-15 and the owner approved the independent reference policy; `astroPolicy` in `scripts/lighthouse-policy.mjs` is the executable contract (score and median transfer limits, non-gating lab diagnostics, per-run noindex).
- Reuse the existing SSH artifact transport; extend trusted server tooling and scoped Nginx configuration only after reviewed tests. Extract to a protected staging directory, verify identity/content, install immutable release bytes under the selected environment/app root, and select a relative `current` pointer atomically. Retain prior releases; failed activation must restore the prior verified pointer or fail closed if none exists. Verify actual Nginx responses against the selected artifact, not merely the pointer.
- Keep HTML and unversioned assets conservatively non-cacheable for the reference; no public indexing and no incidental release metadata exposure. Verify edge behavior, genuine missing-route status, invalid methods/paths, environment isolation and recovery before production promotion. Promote the same verified archive, never rebuild on Shared.

## Implementation and acceptance gates

1. Artifact packaging/identity and negative tests; actual isolated Docker build acceptance.
2. Local artifact runner, desktop/mobile E2E and separately approved Lighthouse baseline/budgets.
3. Independent server install/activation/rollback, delivery and trusted Nginx scope; isolated rehearsals and reviewed operator runbook.
4. Approved staging setup, certificate/DNS checks, activation, public and origin verification, second release and rollback evidence. Preserve existing Web health/identity.
5. Owner approves production promotion of the same verified archive; verify release, routing/TLS/404, non-indexability, cache policy, monitoring and Web isolation. Document evidence in #83/PR #95.

No claim of actual build, installation, publication, rollback or production readiness follows from this decision alone. Stop on failed verification; do not change real services to manufacture a test failure.

## Server engine checkpoint (pre-integration)

- `infra/deploy/static_release.py` implements the isolated server engine with the exact bounded archive contract, root-owned immutable installation, a per-app lock, verified relative symlink publication and a durable pending-activation record. The operator integration must hold the lock for the whole operation and preserve the existing trusted infrastructure lock boundary.
- Both installation and activation reverify bytes, directory membership, ownership and modes. Installation does not select a release. Activation verifies the existing origin first; an explicit rollback can select a verified prior release even if the current one is unhealthy. Failed or interrupted activation restores only a verified prior release or unselects the static root and requires a fail-closed HTTP 503. If recovery cannot be verified, the pending record remains and further installation/activation is refused.
- The origin probe connects to loopback using the selected virtual host and TLS SNI. It verifies the hostname and exact configured origin certificate, status/headers and archived response bytes, without using public DNS. The trusted Nginx configuration must provide the tested HTTP contract, including an actual 503 when unselected.
- Until the trusted receiver recognizes the static receipt, the workstation command intentionally refuses Astro delivery before SSH. The existing Web receipt scanner rejects unknown kinds, so publishing an Astro receipt on the legacy receiver would interfere with Web delivery. No Shared files, services, DNS or certificates are changed by this checkpoint.

## Consequences

Static serving avoids a duplicative Node process and PostgreSQL operations; the operator tooling must explicitly support a second application artifact contract and a separate static activation path. Future content publication, indexing, dynamic rendering or edge hosting requires its own approved constraints. Existing Web deployment tooling remains the reference for process-bound applications, not an obligation for static pages.
