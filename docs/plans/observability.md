# Application Observability Implementation Plan

## Purpose and applicability

This optional blueprint covers application error tracking and diagnostic performance traces, with Sentry as the recommended option for compatible products based on ToySwap experience. Adopt only the signals justified by the brief, privacy assessment and operational needs. Error tracking is not product analytics, a health probe, infrastructure monitoring or an audit log.

| Signal                                        | Purpose and ownership                                                                                                             |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Application error tracking and sampled traces | Diagnose unexpected client/server errors and slow operations against the actual release. This plan.                               |
| Structured application logs                   | Diagnose runtime events and correlate safe outcomes; existing runtime logging remains useful without a SaaS SDK.                  |
| Health and release identity                   | Independent liveness, readiness and immutable version contract; follow the runtime lifecycle and [Linux Build](linux-build.md).   |
| Metrics and infrastructure alerts             | Aggregate service/resource indicators and project-owned alert rules; separate application metrics and server infrastructure work. |
| Product analytics                             | User/product measurement under [Analytics & Consent](analytics-consent.md); not a substitute for error tracking.                  |

In PFC, #57 owns the HTTP health/version contract, #41 the application metrics export and #42 the Prometheus rules. This plan neither implements nor changes those contracts or the independent server revision.

## Prerequisites

- Inventory deployed components and runtimes, critical journeys and expected errors, data classification, privacy-sensitive routes, needed diagnostic context, browser/server egress, performance budget, quotas and alert owners. Decide if local logs and existing metrics are sufficient before adding telemetry.
- If external error tracking is selected, approve the service, project/environment isolation, roles, retention, data location, subprocessors, privacy notice and any required legal/consent review. For highly sensitive domains, prefer a more restrictive or local-only approach; do not assume that disabling default PII collection alone makes a service appropriate.
- Follow [Environment Configuration](../agents/environment.md), [Build and Runtime](../agents/build.md), [Testing](../agents/testing.md) and applicable [Account Lifecycle](account-lifecycle.md) rules. No live service access, telemetry submission, credentials, code publication or deployment is authorized by this plan.

## Implementation sequence

### 1. Define the diagnostic contract and capture boundaries

For a selected Next.js integration, use the supported `@sentry/nextjs` SDK and official setup instructions for the pinned framework/SDK versions. Review generated wizard changes before accepting them; do not run a setup wizard against live accounts or introduce unapproved CI workflows. Select browser, Node server and Edge instrumentation individually; Edge only if actually used.

- Capture unexpected browser rendering/runtime failures, unhandled rejections and meaningful recovered application errors through the appropriate framework hooks/error boundaries. Capture unexpected server route, action, render and worker failures at the owning boundary. Document which automatic integrations and explicit capture calls own each event to prevent duplicate reporting (including client/server representations of one failure).
- Keep user-facing error handling independent of telemetry: safe messages, appropriate HTTP status, retry/recovery and existing error UI remain functional when tracking is disabled or unavailable. A failed SDK/transport must not fail a successful business operation, alter auth or retry the mutation. Use bounded transport resources/flush on shutdown where applicable, without unbounded request blocking.
- Define a small structured vocabulary for component, normalized operation/route template, error class, safe outcome, release and environment. Keep known validation, intentional not-found/denied responses, conflicts, cancellations and routine business outcomes separate from unexpected defects, while preserving meaningful security/availability signals using authorized logs/metrics.
- Select performance tracing only when needed. Instrument representative slow operations and jobs with stable names and bounded attributes, not each UI event. A trace or error report is not proof of successful persistence or external delivery; use the domain contract.

Use server-generated opaque request/correlation IDs and safe trace context to link related records when necessary. Validate accepted incoming IDs and trace headers; never trust them for authentication or authorization. Restrict propagation (including `sentry-trace`, `baggage` or `traceparent` as supported) to expressly approved same-origin or service dependencies and verify CORS. No uncontrolled propagation to third parties or browser redirects. Avoid high-cardinality metric labels, user identifiers or private resource IDs as correlation keys.

### 2. Preserve one artifact and runtime configuration

Use one compatible source/artifact across staging and production. Choose independently approved DSN/project destinations, environment labels and sampling for each runtime. A telemetry environment label is metadata, not a new deployment identity switch. Do not use framework mode (`NODE_ENV`) or substring matching to authorize traffic. Do not introduce `APP_ENV` or special environment-specific build variants.

Illustrative runtime configuration (reuse approved existing names; no required variable schema):

| Purpose                                    | Example                                                                               |
| ------------------------------------------ | ------------------------------------------------------------------------------------- |
| Approved telemetry destination             | `SENTRY_DSN`                                                                          |
| Event grouping environment                 | `SENTRY_ENVIRONMENT`                                                                  |
| Error and trace sampling                   | `SENTRY_ERROR_SAMPLE_RATE`, `SENTRY_TRACES_SAMPLE_RATE`                               |
| Immutable release identity                 | Existing verified artifact metadata, not a mutable current pointer                    |
| Separate authorized source-map publication | Scoped upload token and organization/project selection in the publishing process only |

Missing, empty, invalid or unapproved DSN/configuration means no outbound telemetry. Validate destination scheme/host/project and sampling ranges against an approved configuration policy. Default ordinary dev, DB-free smoke and unapproved QA to no external telemetry. Use independent test resources and explicit runtime selection where verification is authorized. A public browser DSN is a submission identifier, not a secret granting account access; nevertheless restrict it to the intended project and do not expose management/upload tokens. Protect public config responses from cross-environment caching and supply only safe fields, never arbitrary SDK options from the client.

Next.js public environment variables are frozen into the browser bundle at build time. For environment-specific settings use a reviewed runtime bootstrap (for example, a same-origin no-store validated public config or server-provided runtime data) rather than inlining a production DSN. Initialize browser instrumentation once only after validated configuration and any applicable privacy gate, using a supported SDK integration path; explicitly assess early errors that cannot be captured before initialization. Server/Edge initialize in the actual runtime with its authorized settings, not during static generation or compilation. If an SDK integration cannot support this contract, adapt or omit that integration rather than weaken the release rules.

Use no network or provider secrets for ordinary build and quality checks. A valid dummy DSN is not a safe guarantee of no network: automated tests intercept the configured transport and deny external traffic. When configuration is disabled or a privacy gate is not satisfied, no telemetry events, traces, background sessions or trace-propagation headers should be emitted. No fallback to another project, real destination or previously cached configuration.

### 3. Establish privacy-by-design and safe transport

Minimize at capture, sanitize before transport and use provider-side scrubbing/retention/access controls as defense in depth. Scrubbing after arrival cannot prevent data from leaving the runtime. Prefer a positive allowlist of fixed diagnostic fields and safe enumerations; if a type/channel cannot be safely sanitized, disable it or drop unsafe payloads. Do not collect real user information for diagnostic convenience.

- Configure explicit automatic collection restrictions for every selected runtime and the installed SDK version. For supported Sentry v11 versions review `dataCollection` category defaults (including identity, cookies, headers, bodies, query params, GraphQL, AI/MCP, database query data, queue data, local variables and frame context); older versions may use different settings such as `sendDefaultPii`. Never assume an upgrade preserves privacy defaults. Verify actual wire payloads, not just SDK options.
- Do not send raw request/response bodies, auth/session values, cookies, passwords, tokens, API keys, credentials/connection URLs, SQL values, private filenames/URLs, user identity, IP as an event field, medical information, messages, form data, payment or other sensitive data. Exception messages, stack paths, context, breadcrumbs, tags, extras, traces and automatic integrations may contain the same information indirectly. Disable capture of console/network contents, DOM text, screenshots, attachments, logs, profiling and Session Replay by default unless separately selected and reviewed. Ensure Replay integration is absent/disabled, not merely assumed safe from masks.
- Normalize route templates, operation names, request URLs and span names; exclude raw dynamic segments, queries, fragments, referrers, path tokens, private origins and free-text descriptions. Preserve only safe stack frame identifiers/line mappings and generic failure categories. Do not serialize entire exception objects or database/vendor responses. Treat all custom contexts and breadcrumbs as untrusted data.
- Use version-compatible SDK event/breadcrumb/span/log controls (for example `beforeSend`, `beforeBreadcrumb`, trace filters and span sanitization). Error event filters do not cover every trace or envelope type. Streaming and static trace lifecycles have different supported callbacks; verify which is active and how ignored spans/categories are actually removed. Ensure sensitive values cannot leak via exception causes, unhandled paths, attachments or alternative integrations. Avoid manually attaching users or enabling auto-captured payloads.
- Restrict CSP connect targets, outgoing server traffic and any selected relay to approved destinations. If a same-origin relay is necessary, authenticate or otherwise bound submission according to its threat model, validate project/endpoint and envelope limits, prevent arbitrary forwarding/SSRF, and rate-limit abuse. Never use a proxy to evade a privacy gate. Browser/network metadata such as transport IP can reach the recipient infrastructure even with event PII disabled; review this separately. Avoid new session identifiers, cookies or browser persistence unless needed and explicitly approved.

Apply provider-side field scrubbing, restricted project access, retention, deletion processes and safe issue-sharing controls. Use synthetic examples in tests and documentation. Do not include live event payloads, private URLs or secrets in GitHub issues, screenshots or reports. For highly sensitive routes exclude browser instrumentation entirely if their data boundary cannot be guaranteed.

Telemetry and GA4 are independent purposes: do not enable Sentry by piggybacking on analytics consent or send error/session identifiers to GA4. Equally, do not assume error tracking is automatically exempt from consent or privacy requirements. Determine the necessary control per purpose, jurisdiction, data and actual collection behavior; runtime gating must enforce the approved policy even when analytics is denied or withdrawn. Do not add product tracking events or Replay under error-tracking authorization.

### 4. Filter noise and select sampling deliberately

Begin with error tracking and a conservative, explicitly approved quota/budget. Tracing is opt-in with a justified bounded sample rate; use appropriate error/trace sampling controls for the installed SDK and honor the approved distributed-trace policy. Do not use trace sampling as a privacy filter. Sampling means telemetry counts may be incomplete; use aggregate metrics for required denominators and alerting on service health.

Implement narrow, testable predicates for demonstrated noise only: verified browser-extension/injected-script errors, known cancellation signatures or already-handled expected domain outcomes. Compare exception type, mechanism, origin/frame signatures and relevant context rather than message alone. Unknown, incomplete or mixed application/third-party events must remain eligible for reporting if safe; privacy filtering still applies. Avoid broad blanket suppression of network errors, 4xx/5xx, hydration errors or all database conflicts. Pin the relevant SDK/framework behavior, include near-match negative tests and revisit suppression on upgrades.

Monitor rate-limits, dropped events, sampling, queue pressure, transport failures and budget usage without recursively reporting the reporter's own failure. Define coverage/alert behavior for critical defects and newly introduced release regressions. Diagnostic retention and volume must not exceed the approved policy; no universal percentages or alert thresholds.

### 5. Associate diagnostics and private source maps with verified releases

Use the exact immutable source SHA/release ID from the existing verified artifact contract, consistently across browser, server, jobs and relevant Edge runtime. Preserve per-application/dist identity if the same SHA can produce different bundles. Do not derive release from server Git checkout, latest branch, timestamp alone or a mutable deployment pointer. Correlate observed event release with the actual running version and authorized deployment record; old cached browser assets may belong to a previous release.

If readable production stack traces require source maps, generate the appropriate private map and corresponding code/debug-ID metadata for the actual compiled output. Review SDK/bundler support and exact artifact matching (client chunks, server bundles and Edge if used). A source-map upload is publication of source material to a third party, not routine compilation.

- Keep ordinary quality gate and build independent of Sentry credentials and external network. Produce private debug artifacts only as approved; perform explicit source-map/release publication from the exact matching build output with a narrowly scoped upload credential held outside the runtime, Git, browser bundle, logs and release archive. Use a supported separate upload mechanism when available; disable automatic network upload in ordinary build. If the chosen integration cannot separate generation, injection and publication while preserving artifact identity, resolve the build design before enabling it.
- Retain verified private map artifacts long enough for the supported diagnostic window, under restricted access. Verify that maps/source content are excluded from public static assets, serve roots and shipped browser bundles (including inline maps and direct URL access), not merely hidden from sourceMappingURL comments. Do not strip or mutate executable chunks after artifact checksums are recorded.
- Validate debug-ID/release association and actual symbolication on a controlled synthetic failure; check meaningful original function/file/line correspondence for each selected runtime. Source mapping is not proven by a successful compile or upload alone. Keep older supported release maps for cached clients/rollback as required. No unapproved upload, release creation or test event emission.

### 6. Investigate and operate diagnostics

Maintain a concise adopting-product runbook with safe project selection, release correlation, event access, triage, escalation, disable and verification procedure. Use authorized Sentry connector/API access for an identified issue where available; a screenshot or issue title is only a pointer, not root-cause evidence. Inspect the actual sanitized event, frames, time window, environment, release, trace and relevant logs/metrics, then trace the matching revision's code and tests (including domain constraints and concurrency where relevant). Distinguish confirmed facts, inference and hypotheses. Never ask for raw sensitive payloads or expand access solely for convenience. If a connector or event is inaccessible, report the specific missing evidence.

Define alert ownership and a small set of useful application error/regression signals; do not duplicate host, database or proxy alerts in Sentry. Preserve independent health checks and metrics for unavailable SDK/provider scenarios. Do not use Sentry data as the authoritative audit or business-event record. Escalate suspected sensitive-data exposure or missing critical telemetry promptly; disable affected capture, preserve sanitized evidence and follow the approved incident procedure. External event deletion, changes to provider settings and production fixes require their own authorization.

For SDK/framework updates repeat actual capture, filtering, trace, privacy, source-map and CSP checks against the new release. ToySwap's Sentry #292 separates post-release validation from local build/tests: version migrations, changed span names, altered defaults and source mapping must be verified in the actual deployed context. Do not create a publicly accessible crash route in production or cause user-impacting errors merely to test tracking.

## Alternatives and constraints

- Structured logs and existing metrics may be sufficient for a small application. Sentry is a recommendation, not a mandatory external dependency; an approved local/private error tracker or OpenTelemetry pipeline may be appropriate. Avoid duplicating SDKs, tracing providers, collectors or alerts.
- Keep provider/library versions, DSNs, quotas, sampling, retention, CSP and compliance decisions explicit per product. Do not copy ToySwap's environment detection, thresholds, Replay options or deployment-specific build setup.
- Do not introduce any SDK, real telemetry, monitoring service, provider account changes, source upload, mandatory agent rule or demo error route as part of adopting this plan itself. Existing PFC intentional error fixtures are reference tests, not production telemetry endpoints.

## Acceptance criteria for an adopting project

Apply relevant scenarios; document why others do not apply.

| Verification                                  | Expected result                                                                                                                                                                                                                                                                                             |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit: runtime config and initialization       | Missing/invalid/unapproved destination or denied policy yields no transport/propagation; same built artifact supports independent approved environments, no stale cached config, no management token in client.                                                                                             |
| Unit: noise and privacy                       | Known signatures filtered, near matches and actual application failures retained if safe; synthetic canary secrets/PII embedded in messages, nested context, URLs, headers, frames, breadcrumbs and spans cannot reach outgoing payloads.                                                                   |
| Component/integration: capture and resilience | One appropriate report for controlled unexpected client/server failures (Edge/jobs if used); expected errors and recovery remain correct; provider outage, rate limit and disabled config cannot break application operations.                                                                              |
| E2E: transport and policy                     | Desktop/mobile verified artifact with isolated fake transport: inspect actual serialized envelopes and headers across navigation, auth/error and applicable consent transitions; no external requests/trace headers to unapproved origins, Replay, accidental user data or unexpected CSP/CORS regressions. |
| Release/debug artifacts                       | Exact active release/build identity matches events and private map artifacts; controlled minified client/server failure maps to original code; public chunks/routes/archive cannot expose maps or upload credentials; build and smoke do not contact provider.                                              |
| Operational verification                      | Separately approved controlled synthetic events in intended destination show correct environment/release, signal/filter/sampling and symbolication; safe tracing and alert routes validated. Provider settings and real wire data reviewed without copying sensitive content.                               |
| Boundaries                                    | Health/readiness/version and metrics/alerts retain their independent contracts; GA4 policy unaffected, no infrastructure changes, no required external service for ordinary tests.                                                                                                                          |

Run the existing project-wide quality gate, build and applicable isolated release checks. Record exact revision, selected runtime, SDK versions and PASS/FAIL/NOT RUN/N/A in the adopting issue/PR. An intercepted test cannot prove live delivery or production privacy; obtain separate authorization for any controlled external verification.

## References

- [Sentry for Next.js](https://docs.sentry.io/platforms/javascript/guides/nextjs/), [SDK options](https://docs.sentry.io/platforms/javascript/guides/nextjs/configuration/options/) and [filtering](https://docs.sentry.io/platforms/javascript/guides/nextjs/configuration/filtering/)
- [Sentry sensitive-data scrubbing](https://docs.sentry.io/platforms/javascript/guides/nextjs/data-management/sensitive-data/) and [source maps](https://docs.sentry.io/platforms/javascript/guides/nextjs/sourcemaps/)
- [Next.js runtime environment variables](https://nextjs.org/docs/app/guides/environment-variables)
