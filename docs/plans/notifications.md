# Notifications Foundation Implementation Plan

## Purpose and applicability

This optional blueprint covers user-facing domain notifications and delivery channels when required by the product brief. Distinguish notifications about business events from transient feedback about an operation in progress. A product may need email only, an authenticated inbox only, both or neither. Realtime transport and Web Push are independent options, not prerequisites for notifications.

Extend [Web Foundation](web-foundation.md) for accessible UI feedback, [Email](email.md) and [Background Jobs](background-jobs.md) for asynchronous delivery, [Account Lifecycle](account-lifecycle.md), [RBAC](rbac.md), [Internationalization](i18n.md), [API and OpenAPI](api-foundation.md) and [PWA Foundation](pwa-foundation.md). Do not introduce a second global Snackbar or change the existing service-worker caching policy merely to add notifications.

## Prerequisites

- Identify the actual domain events, eligible recipients, required user actions, essential versus optional communications, data sensitivity and expected volume. Agree on the necessary channels, freshness, delivery and retention expectations, device/account boundaries and localization rules.
- Decide if historical messages, unread state, digests, quiet hours, realtime updates or device subscriptions are genuinely needed. Define access revocation and deletion behavior, delivery failure handling and operator visibility before implementing persistence.
- Follow the existing [Database](../agents/database.md), [Environment Configuration](../agents/environment.md), [Testing](../agents/testing.md) and [Application Observability](observability.md) rules. This plan does not authorize adding a database, provider, worker, service, infrastructure, dependencies or production data access.

## Implementation sequence

### 1. Classify events and separate responsibilities

| Concern               | Purpose and boundary                                                                                                                                                                 |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Transient UI feedback | Loading, confirmed operation success, validation, error and recovery. Use the existing accessible feedback provider and inline states; do not persist a toast as a domain event.     |
| Domain notification   | A meaningful event for an eligible user, such as a reply, assignment or workflow transition. Persist per-recipient inbox state only if the product needs history or unread tracking. |
| Delivery channel      | Email, Web Push or another approved channel that conveys an eligible event. Each channel has independent preferences, delivery attempts and results.                                 |
| Realtime transport    | An optional way to signal changes to an active authenticated client. Polling, SSE or WebSocket does not replace durable state or represent a delivered/read notification.            |

HAIOK provides useful precedents: `apps/web/NOTIFICATIONS.md` describes ephemeral, bounded and accessible feedback; `docs/account-notification-settings.md` describes optional Blog/Wiki email preferences, locale and cadence. Its publication-mail event/outbox flow illustrates recording a first publication and recipient work without recreating notifications on unrelated edits. These are examples, not a required taxonomy, package layout or implementation for every project.

Define a product-owned event catalog: stable event type, triggering committed domain transition, actor (if applicable), resource, recipient selection, eligibility, content/template, deduplication identity, priority, channels and expiry. Distinguish security/account/service communications from optional subscriptions. Do not treat every database write, page visit or background refresh as a notification. Use inline feedback for the current interaction; announce domain updates only when meaningful and avoid announcing the same event redundantly.

### 2. Establish recipients, preferences and access

- Derive recipients from trusted server-side domain relationships and current permissions; never grant access through a client-supplied user/tenant ID or notification link. Apply resource- and recipient-scoped authorization to list, detail, count, mutation, preferences, subscription and stream operations, including nested resources and batches. Choose explicit behavior for removed membership or deleted content.
- Define essential communications narrowly according to the product's approved operational needs. Keep optional subscriptions off until the user explicitly chooses them; support independent category/channel preferences and an accessible opt-out. Analytics consent, OS notification permission and server-side communication preferences are distinct decisions.
- Store preferences under the authenticated account with strict validated fields, stable defaults and owner-only mutations. A read may return defaults without persisting consent. Define the precedence of category/channel settings and, when needed, locale, cadence, timezone and quiet hours. Do not silently subscribe on login, locale change, installation or enablement of another channel.
- Determine eligible recipients when recording an event and recheck current preferences, account status, verification and resource access immediately before dispatch. Do not send historical events retroactively unless an explicit product policy requires it. A change can suppress queued work; an already accepted external delivery cannot be recalled. Define cancellation and account deletion consistently with the account lifecycle.
- Use private responses and no shared caching for authenticated notification data. Clear account-specific client state on logout/account switch; reauthorize deep links at the destination. Notifications grant no new access, and untrusted input must not control arbitrary destinations, recipients or templates.

### 3. Model durable state only where needed

Use the existing owning domain service and persistence layer. Where atomicity is required, record the domain transition and durable event/delivery intent in the same database transaction, with uniqueness constraints for a stable event/recipient identity; do not perform external network I/O inside that transaction. Use asynchronous fan-out for large recipient sets with an explicit eligibility snapshot/cutoff and retry-safe checkpoint. Separate the event from recipient state and channel work; a retry must not create a new domain event or inbox item. A uniqueness key may incorporate event version or occurrence where repeat occurrences are legitimate.

For an optional inbox, define a stable notification ID, recipient/account and tenant scope where applicable, event/type, safe display data or reference, created time and nullable read time. Only add dismissed, archived or acknowledged states when required; acknowledgement of a business action is not equivalent to reading a message.

- Use deterministic pagination, bounded page size, a consistent unread filter/count and explicit empty, loading and failure states. Read state belongs to the recipient, not the original event or delivery attempt. Local browser state is not authoritative across devices.
- Provide authorized, idempotent mark-read and, if needed, mark-unread or mark-all-read mutations. No business mutation via GET. For mark-all use an agreed snapshot/cutoff so concurrent newer items are not accidentally marked. Protect concurrent operations using atomic scoped updates and return the resulting authoritative state.
- If a badge is needed, ensure the unread count and its accessible label reflect the same scoped predicate; do not rely on color alone. Render an accessible entry point and keyboard-friendly mobile/desktop inbox; use restrained announcements and the existing Web Foundation feedback.
- Keep only the necessary data. Define whether rendering uses historic snapshots or current authorized content; select safe localized templates and bounded typed data, not arbitrary HTML. Respect locale fallback and existing approved content translations. Never expose raw diagnostics, tokens or unnecessary personal data in notification bodies, logs or links.
- Specify retention, expiry, purging and account deletion for event, inbox, preferences, subscription and delivery metadata independently. Avoid retaining personal content just because it was once sent. Purge using bounded, retry-safe jobs where needed, preserving only approved audit data.

### 4. Deliver independently by channel

Use the [Email](email.md) and [Background Jobs](background-jobs.md) plans for selected email/worker delivery. Use an independently scoped delivery key (event, recipient, channel and destination/cadence where relevant) and a durable delivery lifecycle when retries are needed. Distinguish queued, claimed/processing, accepted by provider, failed/retry scheduled, permanently failed, suppressed and expired; use a delivered state only with an actual trustworthy delivery signal. An accepted email or push does not prove the user saw or read it.

Define the retry budget, expiry, bounded concurrency, idempotency key and handling of ambiguous provider timeouts. Do not promise exactly-once external delivery where the provider cannot guarantee it. One channel's failure must not recreate the inbox item or resend successful unrelated channels. Apply the current eligibility decision and correct locale when dispatching, respecting digest/quiet-hour policies where selected. A digest has its own retry-safe occurrence identity and must not include now-ineligible content.

Keep provider credentials server-only. Log safe event/type/channel/status and opaque correlation IDs; monitor aggregate queue age, retries, latency and failures without per-user/device metric labels or sensitive payloads. Ordinary tests must use synthetic recipients and fake providers, not live email or push. Do not add an operator-facing resend or bulk-send facility without explicit access, audit and abuse-control requirements.

### 5. Add realtime updates only if justified

Start with authoritative authenticated retrieval when opening, refreshing or refocusing the UI. If necessary, add bounded polling with backoff and visibility-aware behavior. Use same-origin Server-Sent Events (SSE) for justified one-way server update signals; choose WebSocket only if bidirectional communication is genuinely required. HAIOK's private SSE pattern is an example of lightweight notification of changes, not a requirement to use PostgreSQL LISTEN/NOTIFY or a separate service.

- Keep the durable server state authoritative. Treat transient signals as invalidation hints; re-fetch current scoped state after reconnect and when necessary to cover initial-fetch/subscribe races. Handle duplicates, out-of-order messages, gaps and overlapping fetches without rolling the UI back to stale counts.
- Native EventSource reconnects; use Last-Event-ID as a replay cursor only when the server actually implements authenticated, bounded durable replay. An ephemeral stream or database notification alone cannot provide lossless replay. A full resync is a valid simpler contract.
- Authenticate the connection, enforce scoped fan-out and define how expired sessions, revoked access and account switches terminate or invalidate existing connections. Do not expose credentials in query strings or leak private event payloads across recipients. Close subscriptions on logout/unmount as appropriate.
- If deployed, document proxy buffering, timeouts, heartbeat, stream limits, multi-instance fan-out, reconnect backoff and observability in the actual runtime contract. Use an explicit recovery path if connection or polling fails. Do not create a realtime endpoint in products that do not need it.

### 6. Add Web Push only if explicitly selected

Web Push is an optional delivery channel for background/offline browser notifications. PWA installation or the existing service worker does not imply push. Support feature detection and graceful fallback for unsupported browsers, denied/revoked permission and offline devices. In a secure context, explain the benefit and request permission only after an intentional user action, never immediately on mount. Browser/OS permission and server-side opt-in must both be respected.

- Register the subscription through an authenticated, validated mutation. Store the endpoint and associated key material under the appropriate account/device scope and protect them as sensitive data. Apply a supported push-service endpoint/egress policy to prevent arbitrary server requests (including SSRF); use maintained Web Push encryption/transport support and keep VAPID private keys server-only where applicable.
- Handle subscription renewal, unsubscribe, permission changes, invalid/expired endpoints and multiple devices. Define shared-browser and logout/account-switch behavior explicitly: do not deliver the previous account's private notifications to the next account. Rebind or remove subscriptions safely; distinguish a device unsubscribe from account-wide category preferences.
- Handle provider responses using the selected transport contract: remove/invalidate the specific terminally expired endpoint (for example 404/410 when applicable), bound retries for throttling/transient failures and respect TTL. Do not infer display or reading from provider acceptance.
- Minimize lock-screen-visible content; avoid sensitive personal data, credentials and arbitrary external URLs. Resolve notification clicks to approved same-origin destinations with fresh authorization and a safe fallback. Never cache private pages or responses as part of adding push. Maintain the existing PWA offline and update contracts.

## Alternatives and constraints

- A product with only immediate operation feedback uses Web Foundation; it needs no domain notification tables.
- Email-only communication may require preferences and an outbox, but no bell, inbox, polling or realtime UI.
- A private inbox may use authoritative reads and no external channel. Add delivery and realtime only to meet explicit needs.
- Choose synchronous server state changes, asynchronous dispatch and appropriate transport independently. Do not require a message broker, cron daemon, worker service, WebSocket, SSE, Web Push, universal notification schema or provider across projects.
- Product teams decide event taxonomy, channel support, policy and legal requirements, retention periods, cadence, scale and UI design with the owner. This optional plan does not expand the unconditional agent rules.

## Acceptance criteria and verification

When a product adopts any part of this plan, record its selected features, skipped options and actual test results in its issue/PR. Do not claim optional implementation verification from documentation review alone.

- Unit: event eligibility, trusted recipient selection, preference defaults and overrides, locale/fallback, expiry, deduplication identity, state transitions and safe template/payload/link validation.
- Integration: duplicate/replayed events and concurrent creation produce the intended single recipient item and delivery intent; foreign recipient/tenant IDs, nested paths, stale access, invalid preferences and unauthorized subscriptions are rejected. Read/unread counts, concurrent mark-one/mark-all cutoff and account deletion match the selected contract.
- Delivery (when selected): synthetic provider success, timeout/ambiguous outcome, retry and permanent failure, suppression after preference change/access revocation, expiry and partial channel failure. Confirm independent status and no duplicate successful channel on retry. No retroactive subscription or external delivery in ordinary tests.
- E2E (when inbox/preferences exist): desktop and mobile, keyboard and accessible names/status, empty/loading/error recovery, read/unread persistence and reload, preference opt-in/withdrawal, logout/account switch and authorized deep links. The existing UI-feedback behavior remains independent.
- Realtime (when selected): initial-fetch race, duplicate/out-of-order hints, dropped messages, disconnect/reconnect and authoritative resync; revoked session and cross-recipient isolation, polling/fallback recovery as applicable.
- Push (when selected): unsupported/denied/revoked permission, explicit user opt-in, subscribe/unsubscribe and endpoint rotation, multiple-device/account-switch isolation, safe click handling, expired endpoint, retry and no private cache. Use fake transport in ordinary checks; verify actual supported-device installation/permission/delivery separately with approved synthetic accounts and provider access.
- Verify project-wide applicable quality gates and preserve existing release/runtime, security and accessibility contracts.

## Official references

- [W3C WCAG 2.2: Status Messages](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html)
- [MDN: Using server-sent events](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events)
- [MDN: Push API](https://developer.mozilla.org/en-US/docs/Web/API/Push_API)
- [MDN: Using the Notifications API](https://developer.mozilla.org/en-US/docs/Web/API/Notifications_API/Using_the_Notifications_API)
- [RFC 8030: Generic Event Delivery Using HTTP Push](https://www.rfc-editor.org/rfc/rfc8030.html)
