# Server Alloy fragments (#124)

This is an optional Web reference, not an installed logging pipeline or a deployment instruction. Use the universal logging canon from PFC #122 after its owner acceptance. Shared Infrastructure #87 must first accept and activate the native configuration directory. The existing PFC infrastructure publisher/installer does not yet manage Alloy scopes; do not manually copy files onto a live host to bypass that contract. Installation, disable/recovery/rollback, and scoped backend/query authorization require a separate reviewed implementation and owner approval.

## Ownership and source contract

Shared Infrastructure owns the collector, its single base configuration, package, sandbox, positions/storage, central Loki, ingestion and read/query authorization. PFC owns only the selected Web environment's pipeline, source format and future dashboard. The reference assumes the Shared-host topology (Alloy and Loki on the same host, trusted loopback); a remote destination requires separate approved private transport. Do not install Alloy or Loki per project.

| Environment | Git source                             | Future installed fragment                    |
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

## Deferred deployment gates

After the Shared directory rollout is accepted, separately approve the PFC infrastructure fragment ownership/manifest/trusted installer scope and exact target environment. Validate the whole prospective directory (base, current peer fragments, candidate), compare installed ownership/modes and avoid unrelated changes. Verify only dedicated source files are readable and not writable by Alloy, including after natural rotation, and that existing source restrictions remain effective. Use controlled reload of the shared collector for approved fragment changes, verify readiness, file-reader/drop counters, memory/storage and continuing peer ingestion. Do not start an absent peer environment. Preserve source identity and persistent offsets; do not replay old logs, change retention or use blanket permissions.

Central Loki's actual retention/access rules and scoped read-only query allowlists must explicitly include the approved PFC streams before activation. Existing ToySwap-only Monitoring MCP scope does not imply PFC access. Verify exact sanitized events using bounded queries, unauthorized access rejection, rotation and restart behavior, and known rollback that removes/restores only the selected fragment and reloads Alloy without changing the shared base/peer. No rollout, dashboard, ACL, backend or MCP changes are authorized by this reference. Matching counts cannot prove exactly-once delivery.

References: [Shared #87 directory migration](https://github.com/Rudchyk/shared-infrastructure/issues/87), [Shared #71 native error privacy contract](https://github.com/Rudchyk/shared-infrastructure/issues/71), [Shared #82 collector metrics](https://github.com/Rudchyk/shared-infrastructure/issues/82). PFC #122 canon; #110 independent environment lifecycle.
