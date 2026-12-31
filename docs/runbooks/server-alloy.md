# Server Alloy fragments and lifecycle (#124, #126)

This optional Web reference uses the accepted universal logging canon (#122), privacy-safe fragments (#124), and the independently managed infrastructure delivery lifecycle (#126). Shared Infrastructure #87 must first accept and activate the native configuration directory. Use only the existing trusted `pfc-infra` workflow; never manually copy a fragment into the active directory. Code acceptance is not live activation approval. Staging is the pilot, not a special implementation. Production uses the same commands with its own environment, source paths and preflight.

## Ownership and source contract

Shared Infrastructure owns the collector, its single base configuration, package, sandbox, positions/storage, central Loki, ingestion and read/query authorization. PFC owns only the selected Web environment's pipeline, source format and future dashboard. The reference assumes the Shared-host topology (Alloy and Loki on the same host, trusted loopback); a remote destination requires separate approved private transport. Do not install Alloy or Loki per project.

| Environment | Git source                             | Installed fragment                           |
| ----------- | -------------------------------------- | -------------------------------------------- |
| Production  | `infra/alloy/pfc-web-production.alloy` | `/etc/alloy/conf.d/pfc-web-production.alloy` |
| Staging     | `infra/alloy/pfc-web-staging.alloy`    | `/etc/alloy/conf.d/pfc-web-staging.alloy`    |

Each fragment reads only the corresponding `/var/log/nginx/pfc-<environment>.access.log` and `/var/log/nginx/pfc-<environment>.error.log` defined in the project's Nginx vhost. Redirect-only HTTP and events outside these vhosts may not be covered. No global logs, rotated archives, application journals or historical backfill. Both can be validated together, or separately when only one environment is installed. All component IDs have project/environment prefixes and will not collide with the existing Shared ToySwap fragment. Do not change those IDs or positions during later migrations without a reviewed state migration.

Nginx `access_log` without an explicit format uses the default combined format. Confirm effective format, path, file identity and owner/ACL on the actual host before activation. This parser accepts a conservative subset of combined lines with explicit timezone offset and origin-form request targets; malformed/unknown input is dropped, not forwarded. Nginx default combined does not include request duration or upstream timing: those fields are deliberately absent. A future requirement for duration analysis needs its own producer/consumer contract and tests, not a fabricated value.

| Stream (job)           | Exact output JSON fields                                                                                                      |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `pfc-web-nginx-access` | Integer schema_version 1, fixed route_category (home, technical, api, static, other), allowlisted method, integer HTTP status |
| `pfc-web-nginx-error`  | Integer schema_version 1, allowlisted severity, finite native error category                                                  |

The error parser uses the reviewed Shared #71 category vocabulary and strict native envelopes: access denied, connection/rate limits, client body/closed connection, upstream timeout/connection/closed/reset/unavailable/invalid or oversized header. Unsupported variants and non-error severity are dropped. Verify the actual host's Nginx/Alloy timezone alignment: error lines use local wall clock, with residual DST ambiguity. Access timestamps include explicit offsets. No raw source lines, IP, query, URI, user, request identifier, header, user agent, referrer, unknown message or timestamps as stream labels. Reconstruct allowlisted JSON and enforce exact output schema, retain only job and the trusted fixed environment label. Temporary parser labels are not exported. Local raw files remain sensitive and are subject to separate source access/retention controls.

## Isolated verification

On an isolated Linux workstation use the separately verified official Alloy v1.23.0 binary (matching Shared's reviewed version); no package installation or live service is necessary. For example:

```bash
ALLOY_BIN=/path/to/verified/alloy python3 -B infra/alloy/test_fragments.py
```

For combined validation with an exact reviewed Shared #87 staging fragment, also set `SHARED_ALLOY_FRAGMENT=/path/to/reviewed/toyswap-staging.alloy`. The tests validate each environment individually and together against a base; the optional peer exercises component name compatibility. The local runtime test substitutes synthetic temporary source files, reads from beginning only for the tests, and replaces the final Loki writer with an echo sink. It starts only a loopback isolated process with disposable state, checks exact payloads/stream labels/timestamps, rejects invalid formats and unapproved environments and checks absence of private sentinels. It does not call live Nginx, Loki, PostgreSQL, or external services. Run the canonical repository quality gate `pnpm check` as well.

## Lifecycle and deployment gates

### Preflight and shared ownership

Before installation, verify the approved target host (`shared` for this reference), exact Git SHA, accepted #110.7 trust-anchor identity, actual split Nginx vhost and dedicated combined/error log paths, installed `alloy.service` configuration directory, pinned Alloy 1.23.0, shared base/peer hashes, health, memory, storage and bounded scoped Loki query access. A clean configuration directory contains only regular root:alloy 0640 top-level `*.alloy` files, exactly one reviewed base (`00-base.alloy` or the previously accepted `base.alloy`), with root:alloy 0750 directory. Match peer identities to the Shared owner's authorized inventory; the PFC operator does not take ownership of those peers.

The selected Web environment must be independently installed; each dedicated source must be a regular single-link `www-data:adm` 0640 file with a named read-only Alloy ACL, effective mask `r--`, no additional principals and no Alloy write access. The root-owned `/var/log/nginx` directory is `root:adm` 0755 with the reviewed default ACL (Alloy read only). The source-specific validator permits the observed Shared `/var/log` root:syslog 0775 layout only with the exact owner/group/access ACL, no additional default/named ACL, and the designated syslog system account as the only non-root group writer; Alloy and www-data must not be syslog members. A root-protected log root also remains supported. All ancestors above the log root, and all trusted infrastructure paths, retain the unchanged root-protected guard. The two specific log files and their directory identities are rechecked after permissions/ACL probes; a replacement during validation requires re-plan. Root and the approved syslog service are trusted to preserve the Nginx directory during operation/rotation; this check is a point-in-time validation, not a persistent inode lock or protection against a compromised trusted log writer. The normal prepare and activate paths repeat the same validation. Never chmod the host log root, broaden group memberships or bypass the source guard. If principals/ACLs drift, stop for owner review. No raw log content is printed. Verify actual source format, natural rotation/ACL and timezone separately after acceptance. Do not provision/start the absent peer. Preserve positions; do not replay historical logs, change retention or use blanket permissions.

All writers and reload operators on the Shared host must honor the root-owned 0600 lock `/run/shared-alloy-config.lock`. The owner selected this path because `/run` is root-owned 0755 while `/run/lock` is 1777. Verify that its parent and ancestors satisfy the existing root-protected-directory guard before rollout. If they do not, stop for owner review; do not change shared directory permissions or bypass the guard. PFC takes its existing `/run/pfc-infra.lock` first, then the shared lock; no application or DB locks are created by Alloy operations. Before any external change, reload **or restart**, Shared operators must also check both `/srv/pfc/{staging,production}/infra/alloy/pending.json` markers, refusing an unrelated operation while either exists. Hold the shared lock through validation, publication and reload; never unlink a lock file. This is an operational prerequisite for all participating Shared writers, not enforcement over unmodified third-party tools. An out-of-band reload/restart can load prepared bytes; schedule no such operation while pending. PFC itself blocks both scopes, checks peer hashes before and after every publication/reload/recovery, and fails closed on unknown drift. Shared Infrastructure #87 documents and supplies the participating writer/reload guard; use that reviewed guard for external operations, not a second lock. The superseded lock location is not supported; never activate a stale #128 operator using the former path.

### Trusted delivery and anchor upgrade

Work, from the reviewed committed revision:

```bash
pnpm deliver:infra --host=shared --revision='<full-Git-SHA>'
```

Confirm the delivered archive SHA-256 and Git revision independently, extract as the unprivileged operator into a new directory, following [server infrastructure](server-infrastructure.md). New archives contain both exact fragment mappings; older archives without the #126 contract keep their historical shape (including #124's reference-only fragments, which were not delivered). The trusted server allowlist checks the whole manifest and every source hash; partial fragments or legacy archives cannot install the Alloy scope.

On an existing trusted #110.7 installation only, following fresh preflight and separately approved exact artifact:

```bash
sudo sha256sum /usr/local/libexec/pfc/infra-revision.py
# Expected preceding #110.7 anchor:
# 046abd6f0f7e33159bbfc9b68471282ee564934be3bc80b8f5c0cbd77f3f394c
sudo bash payload/infra/operator/install.sh --upgrade-alloy
```

The extension pins both old and reviewed new anchor hashes, protects pending state and replaces only the trusted anchor. It does not create either environment or Alloy scope, deploy, or reload. A fresh approved bootstrap uses the new anchor; do not rerun bootstrap against an installed host to bypass the upgrade. Unknown anchors require review, not fallback. Per-environment protected state is initialized only on first approved install under `/srv/pfc/<environment>/infra/alloy`, with retained immutable revisions.

### Independent prepare and activate

For the pilot select staging. The exact same commands apply to production only after separate production GO and its own preflight. Do not activate both by inference.

```bash
ENV=staging
REV='<full-Git-SHA>'
DIGEST='<archive-SHA-256-from-Work>'
sudo pfc-infra status --scope=alloy --environment="$ENV"
sudo pfc-infra install --scope=alloy --environment="$ENV" --revision="$REV" --sha256="$DIGEST" --check
# Review exact selected file and peer hashes; separately approve disk publish.
sudo pfc-infra install --scope=alloy --environment="$ENV" --revision="$REV" --sha256="$DIGEST"
sudo pfc-infra status --scope=alloy --environment="$ENV"
# Separate owner approval of the prepared full-directory candidate:
sudo pfc-infra activate --scope=alloy --environment="$ENV"
sudo pfc-infra status --scope=alloy --environment="$ENV"
```

`--scope=alloy-staging` and `--scope=alloy-production` are equivalent explicit aliases (do not also pass `--environment`). Preview and status use shared read locks if present; neither creates persistent state, target files, lock files or peer environments. Native validation uses only disposable files outside conf.d, as root and Alloy. Apply repeats validation under both exclusive locks and writes only the selected target atomically, with no reload. `pending.json` binds before/after revisions, phase and every peer hash. The current pointer is the last acknowledged reload revision, not the on-disk prepared revision. Status reports both, returns nonzero while pending or drifted, and does not claim effective runtime proof. Keep this nonzero result as evidence, not a reason to blindly retry.

`activate` is a separate privileged action that validates the full actual directory, verifies the reviewed running Alloy executable, active service and private configuration path, then sends a single POST to the local `/-/reload` endpoint and verifies readiness and unchanged PID. It commits the current pointer only after acknowledgement and intact hashes. It does not restart any service. The positive reload response does not prove data ingestion or effective component health; validate reader state, sanitized streams, privacy, peer ingestion, resource limits and natural rotation separately before accepting the reference.

### Disable, rollback and recovery

```bash
sudo pfc-infra disable --scope=alloy --environment="$ENV" --check
sudo pfc-infra disable --scope=alloy --environment="$ENV"
# Separate approval to transition the running collector to the prepared state:
sudo pfc-infra activate --scope=alloy --environment="$ENV"

sudo pfc-infra rollback --scope=alloy --environment="$ENV" --revision='<stored-full-Git-SHA>' --check
sudo pfc-infra rollback --scope=alloy --environment="$ENV" --revision='<stored-full-Git-SHA>'
# Separate approval:
sudo pfc-infra activate --scope=alloy --environment="$ENV"
```

Disable removes only the selected tracked fragment, never source logs, state/offsets, the other environment or Shared collector. Retained archive can be selected again even after disable. No automatic reload. Invalid prospective configuration refuses publication; unknown/unmanaged files, symlinks/hardlinks, ownership or byte drift refuse changes.

On interruption, ambiguous acknowledgement, failed native validation after publication or failed reload, stop unrelated operations. Observe status; the pending marker keeps the other scope blocked. Failed publish/reload attempts restore only recognized previous owned bytes (or absence) if still safe, validate actual combined config, and retain a rollback-prepared marker. Unknown peer/owned drift or missing/corrupt archives fail closed without overwriting unrelated files. For a surviving interrupted phase, explicitly approve recovery:

```bash
sudo pfc-infra recover --scope=alloy --environment="$ENV"
sudo pfc-infra status --scope=alloy --environment="$ENV"
# Separate owner approval of the restored directory and recovery reload:
sudo pfc-infra activate --scope=alloy --environment="$ENV"
```

Recovery is repeatable before activation; it never implicitly reloads, restarts, resets positions or deletes archives. Do not manually remove pending markers, blindly retry or restore stale peer configuration. If recovery cannot complete, preserve evidence and coordinate with Shared before changing any file.

Central Loki's actual retention/access rules and scoped read-only query allowlists must explicitly include the approved PFC streams before activation. Existing ToySwap-only Monitoring MCP scope does not imply PFC access. Verify exact sanitized events using bounded queries, unauthorized access rejection, rotation and restart behavior (only separately authorized), and known rollback that removes/restores only the selected fragment and reloads Alloy without changing the shared base/peer. No rollout, dashboard, ACL, backend or MCP changes are authorized by this reference. Matching counts cannot prove exactly-once delivery.

### Reference acceptance and reuse

Reusable pattern: committed infrastructure artifact, independently trusted mapping, per-component/environment revision store, safe nonpersistent preview/status, protected atomic publish, durable pending recovery, full prospective-directory native validation, shared serialization and separately approved activation. PFC-specific configuration: the selected trusted Shared host/identity, environment names, exact source/target paths, PFC component IDs, categories, stream labels and reviewed loopback backend. No second installer or product-specific requirements in universal canon.

Owner staging validation must confirm actual access and error ingestion under exact PFC job/environment labels, absence of private markers, bounded authorized queries and unauthorized scope rejection, collector/peer health, limits and no unexpected ToySwap regression. Natural log rotation and read-only ACL must be confirmed, not forced. Missing natural positive control remains NOT RUN/PENDING. Only after staging acceptance is this reference accepted; future production uses the same implementation with separate preflight/GO, not a new code task.

References: [ADR 126](../architecture/adr-126-alloy-infra-lifecycle.md), [Shared #87 directory migration](https://github.com/Rudchyk/shared-infrastructure/issues/87), [Shared #71 native error privacy contract](https://github.com/Rudchyk/shared-infrastructure/issues/71), [Shared #82 collector metrics](https://github.com/Rudchyk/shared-infrastructure/issues/82). PFC #122 canon; #110 independent environment lifecycle.
