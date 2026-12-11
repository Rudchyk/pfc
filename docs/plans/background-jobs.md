# Background Jobs Implementation Plan

## Purpose and applicability

This optional blueprint covers delayed, recurring and asynchronous domain work where synchronous execution is insufficient: delivery intents, external synchronization, expiry processing, bounded reconciliation, media processing or other approved jobs. Select only the mechanisms justified by the brief. A job does not require a new service, broker, Redis instance or scheduler by default.

Extend [Email Foundation](email.md), [Media Storage](media-storage.md), [CMS](cms.md) and [Account Lifecycle](account-lifecycle.md) where selected. Their domain-specific authorization, retention and effect rules remain applicable. Infrastructure maintenance (such as database backups) stays under the independently approved server configuration and operational procedures.

## Prerequisites

- Inventory jobs, triggers, business invariants, expected duration, frequency, volume, latency and resource budget, dependencies, ordering, acceptable loss/duplication, expiry, recovery and ownership. Decide which work must survive process restarts and which can be safely recomputed or skipped.
- Identify the actual runtime topology (single process, multiple replicas, serverless, existing scheduler), available database, external services and their idempotency/reconciliation contracts. Agree on who may trigger, pause, inspect and replay jobs.
- Follow [Environment Configuration](../agents/environment.md), [Database](../agents/database.md), [Testing](../agents/testing.md) and [Build and Runtime](../agents/build.md). This plan does not authorize migrations, infrastructure changes, real data access, external side effects or deployment.

## Implementation sequence

### 1. Select the smallest sufficient execution model

Separate the source of work (request, committed event, schedule), durable intent, execution mechanism and actual side effect. They are independent decisions and can be combined.

| Approach                                   | Appropriate when                                                                                             | Important constraint                                                                                                                                                         |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Synchronous domain operation               | Short bounded work whose result is needed immediately                                                        | Keep database transactions short; no slow or uncontrolled external I/O under database locks.                                                                                 |
| Best-effort after commit                   | Non-critical side effects with explicitly acceptable loss                                                    | A crash or runtime termination can lose work; no durable guarantee. Do not depend on unawaited requests or timers surviving a request lifecycle.                             |
| Periodic bounded job                       | Time-based checks, expiry, synchronization or drain of due records                                           | Use an approved existing scheduler and durable eligibility/checkpoints where needed. Define overlap and missed-run behavior.                                                 |
| Transactional outbox or durable job record | A committed domain change must reliably create an intent                                                     | Persist the intent atomically with the domain change; execute after commit using an idempotent consumer. A schedule/worker can drain it.                                     |
| Dedicated worker or managed queue          | Sustained throughput, low latency, resource isolation, long-running work or distributed consumers justify it | Account for extra runtime, persistence, recovery, visibility/lease and redelivery semantics. Separate enqueue and business commit still require atomicity or reconciliation. |

**Recommended for modest PostgreSQL-backed applications:** reuse the existing database for durable intents and a bounded dispatcher, triggered by an approved existing schedule or manual operational entry point. HAIOK publication mail demonstrates this approach. On an existing Linux systemd deployment, a timer plus oneshot service is a practical scheduling recommendation, as used by ToySwap. If the latency or workload genuinely exceeds that model, adopt an appropriately supervised worker. Do not build a general workflow engine to support one recurring job.

### 2. Define the job and its transaction boundary

Maintain server-owned job types and typed, validated payloads. Store stable internal resource/event IDs and only necessary immutable input or version references; do not store credentials, raw sensitive data, arbitrary shell commands, executable code or user-selected destination URLs. Define the current eligibility and ownership checks and revalidate them before effects. Enqueuing a job is not authorization to bypass future revocation, deletion or publication constraints. Scheduled system jobs use a scoped service authority, not a forged user session.

When reliable submission is required, write the durable intent in the same database transaction as the relevant business change. A rollback creates no runnable intent. A committed event with a lost HTTP response must be discoverable and deduplicated upon retry. A separate enqueue after commit risks losing the intent; enqueue before commit risks acting on rolled-back data. If a broker is selected, publish from the outbox after commit and handle duplicate publish/consume; do not pretend a DB transaction spans an independent broker or external service.

Define the minimum persistent state appropriate to the job:

- Stable job type, logical occurrence or business event, resource/tenant scope, payload version, creation and due time, unique logical idempotency key, and optional ordering/priority contract.
- Pending, claimed/running, deferred/retryable, completed, cancelled/suppressed, terminal failure and uncertain-effect states where meaningful. Distinguish accepted/queued from completed; downstream confirmation is separate if needed.
- Attempt count, next eligible time, claim identity/lease expiry, optional checkpoint, safe error category and completion metadata. Use constraints and indexes for uniqueness, due-work selection and bounded cleanup. No universal table schema is required.

Use a database uniqueness constraint or equivalent durable mechanism for logical deduplication across producers; a new random request ID at each retry does not provide idempotency. Reuse an occurrence key across retries, distinguish a deliberately new occurrence, and scope it to the correct owner/resource and effect. For periodic scans of domain state a separate job table may be unnecessary if the eligibility and atomic state transitions already provide the required guarantees.

### 3. Claim and execute work safely under concurrency

For database-backed work, claim due rows atomically in a short transaction (for PostgreSQL, bounded ordered selection with row locks and `FOR UPDATE SKIP LOCKED` followed by updates in that transaction is one option). Apply eligibility filters and deterministic tie-breakers, persist claim identity, lease and attempt information, then commit before performing network I/O or long CPU work. `SKIP LOCKED` is appropriate for queue-like selection, not a general consistent read or a strict FIFO guarantee.

- Coordinate all relevant replicas and entry points. A process-local flag, mutex or a single-host lock cannot protect competing processes on other hosts. A transaction-scoped advisory lock may guard a short singleton database operation; distinguish it from session-scoped locks, which require a dedicated connection and explicit lifecycle management. Do not hold database transactions or pooled connections open for long external tasks.
- Use a unique claim token or monotonic fencing version and compare it with the current claim when renewing, finishing, cancelling or retrying. Set lease deadlines using an authoritative clock (for example, database time); bound the job timeout and renew long leases only while the owner remains healthy. Stop new effect initiation if a lease is lost. Recover expired claims and cap repeated stalls.
- A lease expiry does not prove the previous process stopped. Fencing database updates prevents stale state writes but cannot itself prevent an old worker from calling an external API. Use recipient-side idempotency/fencing, durable step reconciliation or an explicit cautious uncertain-outcome policy for non-idempotent effects.
- Limit per-run and cross-worker concurrency, batch size, runtime, CPU/memory/disk/DB connections, request timeout, payload size and throughput. Coordinate global quotas atomically where necessary; avoid starving normal application traffic. When strict per-resource ordering is required, serialize that scope or validate sequence/version at consumption rather than relying solely on claim ordering.
- Recheck current authorization, eligibility, target version and cancellation immediately before the effect. A cancelled or superseded job must not modify unrelated or newer resources. If cancellation races an irreversible effect already underway, record the outcome honestly.

For effects wholly inside the same database, perform the idempotent domain mutation and completed-state update together in a short transaction with the required claim/version checks. For external I/O, use a stable operation key recognized by the destination where supported, capture minimal evidence and record the result in a separate conditional transaction. For multi-step jobs, persist bounded checkpoints and make each step restart-safe; do not automatically compensate an uncertain successful operation with destructive actions.

### 4. Define retry and recovery semantics explicitly

A durable system should normally expect duplicate execution attempts under crashes, timeouts or expired leases. Aim for idempotent business effects rather than claiming exactly-once execution across independent systems.

| Failure boundary                                     | Required decision                                                                                                                                                                                    |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Before business commit                               | Rollback leaves no committed intent or corresponding external effect.                                                                                                                                |
| After commit, before claim or dispatch               | Durable intent remains discoverable; restart or reconciliation can resume.                                                                                                                           |
| After claim, before effect                           | Expired claim can be recovered safely after checking ownership and eligibility.                                                                                                                      |
| During effect or after effect, before outcome commit | Outcome may be unknown. Reconcile by stable destination identity or retry with actual destination idempotency; otherwise defer for controlled review or explicitly approved duplicate-risk handling. |
| After completion commit, before response/ack         | Repeated invocation sees the recorded completion and does not repeat the effect.                                                                                                                     |

Classify transient connectivity, throttling, timeout, contention and service failures separately from permanent invalid input, revoked authority, incompatible payload, missing configuration or irrecoverable errors. Define bounded exponential backoff with jitter (or provider-directed retry timing), maximum attempts and elapsed time, per-attempt deadline, expiry, and safe terminal disposition. A deferred quota/eligibility check should not necessarily consume a delivery attempt; still bound its lifetime and evaluation rate. Avoid tight retry loops, unbounded requeue or retry cascades across layers.

Use terminal state or a dead-letter mechanism only as needed; preserve enough sanitized evidence to explain and repair failures. Operator replays require scoped authorization, current eligibility and evidence of the prior outcome, and must retain logical idempotency. A manual new occurrence is a separate intentional action. Never auto-replay terminal, expired or restored historical work without product-specific recovery policy.

### 5. Schedule, start and stop explicitly

For recurring tasks define the calendar/time zone or monotonic interval, daylight-saving behavior, occurrence identity, first run, missed-run handling (skip, coalesce, or bounded catch-up), overlap policy, urgency and scheduler ownership. Use UTC for stored instants, with explicit business time zones where calendar semantics require them. A recurring schedule is a trigger, not a guarantee that a job completed.

- On an approved systemd host consider a bounded oneshot service invoked by a timer; use the installed systemd version's supported directives. A timer does not restart an already active target service on that host; `Persistent=true` for calendar timers can trigger once after downtime, not replay every missed occurrence. Define durable catch-up logic when required. Multiple hosts, manual invocations or other services still require shared concurrency controls.
- Reuse an existing cron or platform scheduler where it is the approved runtime mechanism; explicitly handle overlap, missed schedules, authentication and visibility. Avoid a second competing scheduler for the same work. Do not embed production scheduling in web request handlers, module imports, browser sessions or build-time rendering.
- Keep the entry point small: run one bounded job/batch, return meaningful sanitized outcomes and a truthful exit status. A protected internal HTTP POST endpoint is optional when a separate runner must invoke the existing app service. Deny public proxy access, authenticate server-side with scoped runtime credentials, restrict target/origin/method and avoid redirects or token-bearing query strings. Validate both the transport response and the domain outcome; HTTP 2xx alone is not proof of successful work. Manual and scheduled runs use the same guarded service.
- Use independent runtime configuration and least-privilege identities. Scheduler activation is an explicit operator decision; disable background production work by default in builds, DB-free smoke, local dev and unapproved QA. An approved isolated QA run may invoke a bounded job explicitly with verified resources and fake/isolated external effects. Never infer the target from `NODE_ENV` alone or silently fall back to real services.
- For a dedicated worker, supervise its lifecycle and health independently from the web process. On shutdown stop accepting work, finish or safely relinquish claims within a bounded grace period, then let durable recovery handle interrupted effects. Keep handlers compatible with persisted payload versions during release transitions; coordinate draining/pausing and schema changes where compatibility cannot be preserved. Do not schedule jobs from both old and new revisions without coordination.

The adopting product owns actual scheduler/service units and permissions, deployed through the separately authorized versioned server configuration. App releases own the compatible job handlers and contracts. Do not copy another project's absolute paths, credentials, schedules, service identities or environment-loading scripts.

### 6. Observe and recover without unsafe replay

Record structured, sanitized outcomes with job kind, opaque correlation ID, attempt, duration, state transition and error class. Expose bounded metrics appropriate to the selected workloads: pending/due count, oldest due age, throughput, active claims, stale leases, retry and terminal/uncertain totals, run duration and last successful run. Distinguish empty work from disabled, unavailable, failed or incomplete work. Do not put resource IDs, recipients, secrets or payloads into metric labels, logs or telemetry; avoid high-cardinality dimensions.

Define service-specific freshness and backlog thresholds, alert routing and operational runbooks. A live process or running timer is not proof that jobs are completing. Provide authorized read-only inspection, scoped pause/disable, bounded retry and reconciliation where needed; avoid general arbitrary execution or bulk replay controls. Keep retention and cleanup bounded; preserve deduplication evidence for the relevant retry window and never delete active or unresolved work.

A database restore may reintroduce previously executed jobs or stale eligibility. Before activating restored workers isolate their external destinations, verify restored state, reconcile destination evidence, expire obsolete jobs and revalidate current domain conditions. Pause and coordinate dispatch during migrations or operational restore as appropriate; respect the database operation lock and approved release workflow. Resume only after an authorized explicit decision and a verified safe baseline.

## Alternatives and constraints

- HAIOK publication outbox illustrates atomic event creation, unique event/recipient identity, bounded drain, PostgreSQL queue claims, claim-conditional updates, retry and rate limits. ToySwap demonstrates systemd timer/oneshot dispatch and domain cooldown rules. Do not copy network I/O under database locks or treat a timer trigger as completion evidence.
- Prefer the existing database and scheduler when they already meet the brief. A dedicated queue library (for example BullMQ), broker or managed scheduler may be justified by measured latency/scale/operational requirements; evaluate actual backend, durability, redelivery, recovery, version and resource cost. Do not require Redis or another service by convention.
- Keep domain behavior in the existing services, not duplicated in scripts, cron definitions or worker handlers. No new dependency, infrastructure service, database table, universal scheduler, mandatory agent rule or demonstration job is imposed by this blueprint.

## Acceptance criteria for an adopting project

Apply relevant scenarios; record why any are not applicable.

| Verification                                     | Expected result                                                                                                                                                                                                                                                                  |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit: state, schedule and retry                  | Valid/invalid payloads, state transitions, deterministic fake-clock due times, expiry, backoff limits, cooldown, time zone/DST and missed-run policy behave as specified.                                                                                                        |
| Unit/component: guards and outcomes              | Unauthorized trigger, invalid target, disabled/missing configuration, cancelled/superseded work and unsuitable payload cannot execute; status reports distinguish queued, completed, deferred, failure and unknown outcome.                                                      |
| Integration: atomic production and deduplication | Rollback creates no runnable intent; concurrent/repeated domain commit creates one logical intent; crash after commit before dispatch leaves recoverable work.                                                                                                                   |
| Integration: concurrent execution                | Multiple independently connected consumers, overlapping scheduled/manual runs and competing claims cannot duplicate protected effects; lease expiry, renewal, stale completion and cancellation races are handled; no slow I/O under DB locks.                                   |
| Integration: faults and external effects         | Inject termination before effect, after effect before result commit, after completion before acknowledgement, timeout, partial progress, quota and permanent failure. Verify idempotency/reconciliation, bounded retries, honest uncertainty and terminal state.                 |
| Integration: recovery and resource bounds        | Restart, shutdown, payload-version compatibility, overdue/overlapping runs, backlog, fairness and global limits follow policy; restore cannot silently replay completed or expired work; scoped cleanup leaves active/unrelated work intact.                                     |
| E2E/operational: isolation and authorization     | Approved isolated runtime exercises real job handlers with synthetic fixtures and fake/isolated effects; build, smoke, unapproved QA and public routes cannot start jobs or reach live services. Verify meaningful exit status, safe counters and alerts without sensitive data. |
| Release verification                             | Project-wide gate and relevant native build pass; separately authorized runtime/DB testing follows existing rules and preserves schema/fixture baselines. Verify actual installed scheduler units and release compatibility if adopted.                                          |

Record verification evidence and unexecuted checks in the adopting issue/PR. This blueprint does not establish an implemented or deployed job system.

## References

- [PostgreSQL SELECT locking clause](https://www.postgresql.org/docs/current/sql-select.html) and [explicit locking](https://www.postgresql.org/docs/current/explicit-locking.html)
- [systemd.timer](https://www.freedesktop.org/software/systemd/man/latest/systemd.timer.html)
- [Transactional outbox pattern — AWS Prescriptive Guidance](https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/transactional-outbox.html) (pattern reference, not a provider requirement)
- [BullMQ idempotent jobs](https://docs.bullmq.io/patterns/idempotent-jobs) and [stalled jobs](https://docs.bullmq.io/guide/jobs/stalled) (optional queue example)
