# Email Foundation Implementation Plan

## Purpose and applicability

This is an optional blueprint for products that need to send email: account verification, security/service notices, domain-event messages, internal alerts, reminders or subscribed editorial communications. Select only the categories justified by the brief. Email is a delivery channel, not the authoritative record of a business operation, and does not imply that a product needs marketing, newsletters, a queue or its own mail server.

Follow [Internationalization](i18n.md), [Account Lifecycle](account-lifecycle.md), [CMS](cms.md) and [RBAC](rbac.md) where selected. Keep [Analytics & Consent](analytics-consent.md) separate: analytics permission is not email subscription permission.

## Prerequisites

- Inventory message purposes, recipients, triggering events, required delivery latency/reliability, expiry, languages, expected volumes, sender identity and owner-approved communication policy. Identify which messages are essential to a requested service and which are optional.
- Confirm the approved sending service/domain, credentials, provider limits, permitted recipients, environment isolation, recovery and observability requirements. Decide whether an authentication provider already owns account verification or recovery mail; do not duplicate it.
- Review applicable privacy, electronic communications and direct-marketing requirements for the product's audiences and jurisdictions, including lawful basis, consent evidence, unsubscribe, retention and provider data processing. Obtain appropriate review before enabling real sending; this plan is not a jurisdiction-specific legal determination.
- Follow [Environment Configuration](../agents/environment.md), [Database](../agents/database.md), [Testing](../agents/testing.md) and [Build and Runtime](../agents/build.md). This plan does not authorize production mail, provider/DNS changes, migrations or service provisioning.

## Implementation sequence

### 1. Define the message catalog and preferences

| Category                                    | Examples                                                             | Delivery policy                                                                                                                                                                              |
| ------------------------------------------- | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Account/security or necessary transactional | Verification, account security alert, requested service confirmation | Send only for the authorized purpose and intended recipient. Determine necessity, lawful basis, expiry and abuse controls; do not append promotional content.                                |
| Optional product communication              | Activity reminders, subscribed announcements, newsletters, digests   | Explicit purpose-specific opt-in by default; allow withdrawal and relevant frequency/language preferences. Do not silently opt in existing accounts or infer consent from unrelated actions. |
| Internal operational                        | Registration or moderation alert                                     | Restricted recipient and minimal information; separate operator authorization and limits. Email is not a substitute for durable monitoring or administrative state.                          |

Define a stable message kind, event identity, audience, template, eligibility, locale, trigger, expiry and delivery policy. Keep the catalog and domain event construction server-owned. If the brief needs preferences, persist them by account and relevant topic/channel, with consent version, source and timestamp as appropriate. Offer accessible authenticated settings, clear explanations and a straightforward unsubscribe mechanism for optional mail. No optional subscription is required to use unrelated services.

Resolve recipients from authorized server-side state (for example, a verified account email or approved operator mailbox); verify new addresses where required before enabling subscriptions. For an address-verification flow the pending unverified address is the intentional exception: use a purpose-bound challenge, prevent enumeration and rate-limit initiation/resends. Recheck current account status, verified contact, preferences, frequency, publication state and message expiry before dispatch, not just at enqueue. Honor opt-out, deletion, suspension and suppression where applicable. Define the boundary for already in-flight messages; withdrawal cannot recall mail previously accepted by a provider.

Use explicit cooldowns, deduplication and bounded digest batches only for categories that need them. Never treat a newly enabled subscription as authorization to send a backlog. Decide how changing preferences or contact addresses affects pending work.

### 2. Configure one server-side delivery boundary

**Recommended SMTP library: Nodemailer** for Node.js projects when SMTP meets the brief. HAIOK and ToySwap use it for server-side delivery. Verify maintained versions, runtime compatibility and provider support before selection. An approved provider API or existing identity-provider email service is an alternative; no provider, library or queue is mandatory.

Expose a typed server-only delivery interface with a validated message contract, separate from domain code and rendering. Do not expose a general-purpose send-mail endpoint or permit browsers to choose arbitrary recipients, sender, SMTP host, raw headers or attachment sources. Authorize any user-facing trigger and rate-limit per actor, target and category as needed. Internal dispatch entry points are non-public, authenticated and bounded; do not rely on an obscure path.

Inject configuration at runtime using the same keys in independent environment profiles; use the canonical environment rules. For example, an SMTP integration may need:

| Configuration purpose                   | Illustrative keys (not a required schema)          |
| --------------------------------------- | -------------------------------------------------- |
| Explicit enablement                     | `EMAIL_ENABLED`                                    |
| Approved submission host and port       | `SMTP_HOST`, `SMTP_PORT`                           |
| Authentication (if required by service) | `SMTP_USER`, `SMTP_PASSWORD` or approved token     |
| Approved sender and reply policy        | `EMAIL_FROM`, `EMAIL_REPLY_TO`                     |
| Absolute application link origin        | Approved existing public-origin configuration      |
| Isolated test delivery                  | Approved local sink / fake transport configuration |

Choose either one validated connection URL or structured settings, not conflicting sources. Reuse existing approved configuration keys; do not introduce a deployment-name variable or infer environment identity from `NODE_ENV`. Server-only credentials, job tokens and signing keys are private runtime values; commit templates only, never real sender credentials, authenticated connection URLs or secrets. Separate transport accounts/permissions and approved destinations per environment. An enabled but incomplete or unsafe configuration must produce an explicit failure/unavailable outcome; disabled, skipped and captured test messages are not successful real sends.

For remote SMTP submission require authenticated TLS with certificate verification: implicit TLS (commonly 465) or mandatory STARTTLS (commonly 587) according to provider documentation. With Nodemailer, select `secure` appropriately and require STARTTLS for the latter configuration. Never disable certificate validation or fall back to plaintext for real mail. A deliberately isolated local test sink may use a separately approved local-only connection policy. Bound connection, greeting and socket timeouts, concurrency, message size and provider rate/quota. Keep build and DB-free smoke independent of SMTP, SMTP credentials and external connectivity.

Approve the From display name/address, envelope return/bounce address and Reply-To behavior. Verify SPF, DKIM and DMARC configuration/alignment for the selected sender domain and current provider/recipient requirements before real sending. Distinguish provider-specific sender requirements (including bulk-sender thresholds) from legal requirements. Do not configure live DNS or test real addresses without authorization.

### 3. Render localized, safe and accessible messages

Keep rendering independent of database/network calls and delivery. Use typed data and reusable brand/layout primitives with a localized subject, meaningful plain-text alternative and HTML where useful. Reuse approved brand assets and translation conventions, not a browser UI framework or a particular product's templates. HAIOK's typed functions and shared email-safe layout are a lightweight example; introduce a template engine only if complexity warrants it.

- Resolve language from an explicit saved communication preference or the approved fallback policy. UI language navigation must not silently change a persisted preference. Distinguish template language from available content translation; link only actually published, authorized content.
- Render readable mobile-friendly email with accessible link labels, semantic content, alt text, sufficient contrast and email-client-compatible inline styling. Ensure the message remains usable without images or HTML. If branding needs an inline logo, a bounded trusted PNG with CID is one option. No scripts, remote fonts or tracking pixels by default.
- Escape untrusted text and HTML attributes by context; sanitize approved rich content if selected. Reject control characters in header/address fields, validate mailbox counts and use structured library APIs. Never pass arbitrary user input into headers, raw HTML, paths or URLs.
- Construct absolute HTTPS application links from the approved origin and known localized routes, never from an untrusted request Host or client URL. Sensitive action tokens are purpose- and recipient-bound, unpredictable or securely signed, short-lived as appropriate and invalidated/replay-safe according to purpose. Do not expose them in logs, referrers or analytics; GET previews/link scanners must not consume verification/recovery actions or accidentally change subscriptions.
- For optional subscription messages include a visible, easy unsubscribe action. Where recipient/provider rules or the approved policy require one-click unsubscribe, implement RFC 8058 signed list headers and scoped idempotent HTTPS POST; ordinary GET navigation should show a confirmation instead of silently changing state. Unsubscribe must not require a fresh login when using a valid scoped capability. Protect it against forgery and replay outside the intended topic.
- Attachments are optional. Only use authorized, bounded content with verified type and safe metadata; follow [Media Storage](media-storage.md) for actual file lifecycles. Disable arbitrary file/URL resolution in the delivery library (Nodemailer supports `disableFileAccess` and `disableUrlAccess`); pass approved bytes/streams explicitly. Avoid sending sensitive documents or personal data unless the brief and security review justify it.

### 4. Separate business transactions from dispatch

A business transaction must not await SMTP or a provider HTTP request while holding database locks. Persist the domain outcome independently; show truthful business success and delivery status if relevant. A rollback must not leave an email announcing an uncommitted event. For flows whose purpose is sending mail (such as requesting a verification link), distinguish a safely queued request from actual transport acceptance, without exposing account existence.

Choose the smallest suitable reliability mechanism:

| Approach                                  | When appropriate                                                          | Limitation                                                                                                                                         |
| ----------------------------------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bounded best-effort delivery after commit | Non-critical messages where occasional loss is acceptable                 | A crash between commit and send can lose the message. Explicitly document this tradeoff and do not claim reliable delivery.                        |
| Durable transactional outbox              | A committed domain event must reliably create a delivery intent           | Insert the intent in the same database transaction as the event; dispatch outside it. Requires durable state, concurrency protection and recovery. |
| Existing durable job/provider mechanism   | Product already has justified asynchronous execution or provider features | Ensure event-to-job atomicity or explicit reconciliation; a separate enqueue after commit alone is not transactional.                              |

For a durable outbox, define a stable unique key covering the event, message kind, recipient scope and occurrence (or approved digest window), not a new random key on each retry. The event producer must recognize repeated or concurrent requests. Store only required payload or references, status, attempt count, next attempt, lease/claim identity and timestamps. Keep tokens and data subject to retention and access restrictions; do not persist entire rendered bodies unless justified.

Claim a bounded batch atomically, commit the claim before network I/O, and use a lease/fencing or equivalent mechanism across concurrent dispatchers, with bounded execution and stale-claim recovery. Do not allow an old worker to overwrite a newer attempt's outcome. Check current eligibility immediately before sending. Persist the accepted/rejected/uncertain result using the correct claim identity. Use a stable provider idempotency key where supported; a stable SMTP Message-ID aids correlation but does not guarantee deduplication.

Model delivery states with honest semantics (adapt names to the product):

- Pending/queued, claimed/sending, deferred/retryable, cancelled/suppressed and permanently failed describe internal work.
- Accepted means the transport accepted the intended envelope recipient and message. SMTP acceptance is not proof of inbox delivery or reading.
- Delivered/bounced/complained require corresponding trustworthy provider evidence if supported; otherwise leave downstream delivery unknown. Account for partial acceptance per recipient; prefer separate messages for independent recipients.
- An interrupted connection after submission or crash before saving acceptance is ambiguous. Exactly-once SMTP delivery cannot be guaranteed; define category-specific handling (provider reconciliation, controlled retry with duplicate risk, or operator review). Do not blindly resend an entire accepted batch or silently mark an ambiguous attempt as delivered.

Retry transient conditions with bounded attempts, backoff/jitter and expiry; treat invalid recipients, permanent refusals and misconfiguration separately. Honor provider retry instructions when applicable. Do not retry suppressed or expired messages. Alert on exhausted/uncertain work where the category warrants it; authorize and audit any operator replay, re-check current eligibility and avoid duplicate accepted deliveries. Implement scheduling/worker lifecycle only when required (see #75, Background Jobs); in-process timers alone do not provide durable multi-replica coordination.

### 5. Isolate tests and operate delivery safely

Use a deterministic injected fake transport for unit tests and error simulation. Where useful, Nodemailer stream transport generates MIME without sending over the network. For integration/E2E use a disposable non-relaying local SMTP capture sink (or equivalent isolated provider sandbox with verified no-external-delivery guarantees), synthetic mailboxes and explicit test resources. Never use production credentials, copied real recipient lists or a public SMTP relay in QA. Restrict runtime egress and validate the actual sink destination independently of database/runner checks; do not allow missing test configuration to fall back to real delivery. If a recipient override is used, enforce all envelope recipients including CC/BCC and prevent forwarding to intended addresses. Reset captured messages between tests, protect captured token/body artifacts and label captures distinctly from real acceptance.

Track safe counts of pending, accepted, retry, failed, suppressed and uncertain deliveries, queue age, retry exhaustion and quota issues where applicable. Use sanitized error categories and opaque correlation identifiers; never log email bodies, credentials, raw provider payloads, full recipient addresses or token-bearing URLs. Do not record personal data in analytics. If provider webhooks are adopted, verify signatures and replay protection against raw requests and reconcile duplicate/out-of-order events within the correct account and message scope. Handle hard bounces/complaints and suppression according to approved policy.

Document environment setup, sender verification, disable/kill switch, safe inspection, recovery and test procedure in the adopting product's README/runbook. Confirm disabling delivery prevents new submissions while preserving the approved pending-work policy. Before restoring a database containing queued messages, keep delivery disabled, isolate the destination, reconcile already accepted and expired work and re-check preferences; do not replay historical messages on restart/restore. Approve the first real delivery separately with a controlled recipient and verify the actual provider outcome. No reference application feature or real sending is required to adopt this planning document.

## Alternatives and constraints

- Simple service messages may need no dedicated worker, queue, newsletter infrastructure or notification UI. Use existing approved authentication or domain services rather than duplicate them.
- SMTP offers transport portability; a provider API may be justified by idempotency, delivery events, quotas or operational needs. No mandated vendor, protocol, schema, scheduler, template engine or real-time delivery SLA.
- HAIOK's registration and first-publication flows demonstrate event persistence, localized templates, opt-in, digest scheduling and dispatch outside the editorial transaction. ToySwap's reminder flows demonstrate explicit eligibility, locale, cooldown and unsubscribe. Do not copy product-specific intervals, addresses, weak fallback signing secrets or network I/O under database locks.
- Email is one channel; broader notification preferences and cross-channel behavior are separate decisions (#78, Notifications). No marketing program, legal policy, infrastructure revision or mandatory agent rule is introduced by this plan.

## Acceptance criteria for an adopting project

Apply relevant scenarios and document why any are not applicable.

| Verification                               | Expected result                                                                                                                                                                                                                                       |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit: configuration and transport          | Disabled or invalid configuration cannot send; correct approved sender, TLS and timeouts; remote QA destination, missing sink, arbitrary headers/recipients or unauthorized file/URL reads rejected.                                                  |
| Unit: templates and localization           | Supported locales, fallback and persisted preference correct; equivalent useful HTML/plain text, malicious input escaped/rejected, correct absolute links and no unapproved assets or personal data.                                                  |
| Integration: eligibility and authorization | Unverified/wrong/deleted accounts, forged tokens, unauthorized triggers and opted-out/expired/suppressed subscriptions cannot send; transactional categories remain independently governed; cooldown/digest rules apply.                              |
| Integration: transaction and idempotency   | Rollback creates no dispatchable event; duplicate/concurrent event requests yield one intent; domain success survives provider failure; concurrent claims and stale leases cannot overwrite results; no network under DB locks.                       |
| Integration: failure and recovery          | Simulate transient/permanent failures, partial acceptance, timeout after submission, crash before result persistence, exhausted retries and restore; no false delivery claims, uncontrolled retries or automatic historical replay.                   |
| E2E: user-facing flows                     | With synthetic identities, settings persist, locale and email content match, opt-out prevents subsequent eligible sends, forged/expired links and scanner GET cannot mutate state; optional unsubscribe and account verification work where selected. |
| E2E: isolated transport                    | Inspect captured MIME/envelope and exact intended synthetic recipients/count; prove real outbound email is impossible under approved QA configuration, including incorrect/missing settings and CC/BCC.                                               |
| Release and operations                     | Existing quality gate and target build pass, smoke is credential/network-independent; approved sender identity and delivery controls verified before separately authorized real dispatch; safe diagnostics, disable and recovery documented.          |

Record evidence in the adopting issue/PR. This plan alone does not establish that a mail system has been implemented or tested.

## References

- [Nodemailer SMTP transport](https://nodemailer.com/smtp), [message configuration](https://nodemailer.com/message) and [stream transport](https://nodemailer.com/transports/stream)
- [RFC 5321: SMTP](https://www.rfc-editor.org/rfc/rfc5321.html) and [RFC 1047: duplicate messages and SMTP](https://www.rfc-editor.org/info/rfc1047/)
- [RFC 8058: one-click unsubscribe](https://www.rfc-editor.org/rfc/rfc8058.html)
- [Gmail email sender guidelines](https://support.google.com/mail/answer/81126) (recipient-provider example; check current requirements)
- [OWASP Forgot Password Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html) (secure action-link guidance)
