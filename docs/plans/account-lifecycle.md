# User Account Lifecycle Implementation Plan

## Purpose and applicability

This is an optional blueprint for products with persistent user accounts or profiles. Select it only when the brief requires managing an account beyond authentication. Authentication establishes identity; account lifecycle controls the product's relationship with that identity and its associated data. Neither self-registration nor self-service deletion is automatically a requirement of every product.

Extend the existing [Web Foundation](web-foundation.md). Select [Google Authentication](auth-google.md), [Keycloak Authentication](auth-keycloak.md), [Login First](login-first.md), [RBAC](rbac.md), [Admin Panel](admin-panel.md) and [Internationalization](i18n.md) only where applicable. Do not introduce a second authentication, authorization or administration subsystem.

## Prerequisites

- Agree on account ownership, admission and registration, identity provider, authoritative profile fields, user/staff operations, session strategy, recovery, and the required account states and transitions.
- Identify all data owners, dependencies, integrations, storage and backup boundaries. Decide what happens to each data class on deactivation or erasure, including shared content and outstanding obligations. Obtain owner and applicable privacy/legal review before fixing retention durations or making public promises.
- Decide whether user-facing settings, self-service export/deletion, a verified support channel or staff-managed lifecycle are required. Determine applicable rights and exceptions independently of whether the product supports self-service.
- Follow [Environment Configuration](../agents/environment.md), [Database](../agents/database.md), [Testing](../agents/testing.md) and [Build and Runtime](../agents/build.md). This plan does not authorize migrations, provider administration, access to real user data or deployment.

## Implementation sequence

### 1. Establish identity and provisioning boundaries

Separate:

- External identity: the provider owns credentials, recovery, MFA and identity claims according to the selected integration. Use the validated OIDC issuer and subject together as the binding key, or the approved equivalent for a different mechanism. Email, display name and other changeable claims are not account keys.
- Local account: use a stable internal identifier for ownership, memberships, permissions and relations. Maintain a unique provider binding in its intended product boundary. Shared SSO does not imply shared local accounts, data or authorization.
- Product profile: define which fields are provider-managed, user-editable or staff-managed. Keep profile synchronization and role assignment explicit; do not overwrite locally owned data from incidental login claims.

Choose verified first-login provisioning, invitation, pre-provisioning or restricted admission to match the brief. Create the account and required baseline records atomically, with an enforceable uniqueness constraint and idempotent handling of repeated/concurrent callbacks. Emit any required registration effects only once through the appropriate existing transaction or durable delivery mechanism. An ordinary profile read, prefetch, failed callback or stale session must not create an account.

Only link or replace an identity through an explicit verified flow that proves control of the relevant identities and rechecks uniqueness. Do not merge accounts automatically by matching email, accept a client-supplied subject, or unlink the last usable credential without an approved recovery path.

### 2. Define lifecycle states and authorization

Use the smallest state model that satisfies the approved policy. The following are conceptual distinctions, not mandatory database columns or status names.

| State or operation                       | Intended effect                                                                                                            |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Active                                   | Normal access subject to admission and resource permissions.                                                               |
| Restricted or suspended, if selected     | Deny designated capabilities or ordinary access; distinguish a moderation decision from identity deletion.                 |
| Deactivated, if selected                 | Disable normal access while retaining the data required for the documented reversible period or condition.                 |
| Erasure requested/in progress, if needed | Block new conflicting operations and track the approved erasure process until its required effects complete.               |
| Erased                                   | The former local account is no longer usable. Only separately justified residual records remain under the approved policy. |

Define permitted transitions, authorized actors, reason, effects on capabilities/sessions, cancellation or recovery conditions and finality. Keep role assignment, moderation restrictions, account state and analytics consent independent. A disabled provider identity does not automatically erase local data, and removing a local account does not by default delete the external identity.

Use one server-only account lifecycle service or existing domain boundary for user, staff and background operations. Resolve the actor from a verified session, the target from authoritative storage and check ownership or the explicit staff capability on every request. Staff operations must respect tenant/product scope and protected ownership/administrative constraints; staff access is not blanket permission to inspect or export personal data. Fail closed on missing identity, unavailable policy or stale state. Do not rely on UI, layout or route guards alone.

### 3. Provide account settings and safe recovery

Reuse the existing application shell, accessible forms, loading/feedback/error components and localization when selected. Expose the account settings through the approved navigation and show only implemented actions. Use explicit field allowlists, server validation and DTOs; never expose provider tokens, secrets, internal restrictions or other users' data in a profile projection.

- Separate ordinary edits from sensitive changes such as linking identity, changing recovery/contact details, revoking other sessions or final deletion. Require policy-appropriate fresh authentication and additional verification where warranted; confirm the same verified identity on return. A refreshed application token alone is not fresh user authentication.
- Use deliberate confirmation that explains the actual effects, reversibility, retained data and next steps. Preserve server-side CSRF/origin protection and method validation; a checkbox or typed confirmation is not proof of identity.
- Provide a safe verified way to request applicable account rights and support even when normal access is suspended or lost. Prefer the existing settings UI where it can enforce an independent, existing-account-only rights boundary; otherwise use an approved support flow. Permit only the specific rights operations, not ordinary restricted capabilities. Do not initialize a missing account merely to display a rights screen.
- Use provider-managed recovery for provider credentials. Do not create a parallel password or provider-administration UI by default. Handle failed/cancelled reauthentication, expired confirmations and provider outages without replaying a destructive action automatically.

### 4. Coordinate deactivation, revocation and re-registration

Distinguish local application sessions, provider SSO sessions, refresh tokens and other issued credentials. Apply the selected authentication plan for all relevant local-session invalidation, scope of federated logout and provider-specific token handling. For Keycloak, preserve the chosen RP-initiated and back-channel logout behavior; local account erasure must not silently remove a realm identity or another product's account.

For disabling or erasing access, enforce revocation on the server across every affected entry point and replica, including outstanding JWTs, refreshes, API credentials, queued work and long-lived connections if present. Choose a suitable mechanism such as server-side session revocation or an account version/epoch check; clearing a browser cookie is insufficient. Define a bounded propagation policy and prevent conflicting writes during the transition. Invalidate private client/server caches, offline state and outstanding downloads as appropriate; never allow a stale tab to regain access.

A new authentic sign-in after erasure is distinct from replay of a previously issued session. Explicitly choose whether re-registration is permitted, whether it creates a new independent account, and how it interacts with provider-managed admission. If preventing stale-session resurrection requires a deletion marker (tombstone), use only a purpose-limited minimal record, protect its identifier and define expiry based on proven maximum credential lifetime and replay boundaries. Verify creation and erasure under the same concurrency protection. A pseudonymous digest is not necessarily anonymous data. Do not use it as an indefinite ban, carry over deleted history or build cross-provider tracking by default. Any separate anti-evasion retention requires explicit justification, review and approval.

### 5. Inventory data and implement approved erasure

Create a product-specific data-disposition matrix before changing schema or implementing erasure. For every class record its owner, purpose, dependencies, deletion/anonymization/retention decision, authorized access, retention trigger and duration, cleanup mechanism and recovery behavior.

| Data class (where present)                                                              | Decision to document                                                                                                                    |
| --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Account, profile, local bindings, preferences, sessions and credentials                 | Remove or disable the intended records and all access paths; specify any minimal justified residual marker.                             |
| Owned business records and private files                                                | Delete, transfer or retain only as justified; verify foreign keys and storage ownership.                                                |
| Shared/public content, communications, collaborative resources                          | Determine redaction, attribution removal, ownership transfer or deletion without unintentionally deleting another user's data.          |
| Financial/legal records, moderation evidence and audit                                  | Retain only necessary data under a documented basis, scope, access restriction and expiry/review procedure; no generic indefinite hold. |
| Derived data, indexes, caches, analytics, notifications, outbox and external processors | Apply appropriate removal, invalidation or downstream instructions; prevent delayed events from recreating deleted data.                |
| Backups and recovery copies                                                             | Define protected retention and expiry; reconcile completed erasures before restored data is exposed or jobs resume.                     |

Do not equate soft deletion with completed erasure or pseudonymization with irreversible anonymization. Check actual foreign keys and cascade/restrict behavior, not merely the primary user row. Preserve related data only according to the approved matrix; surface ownership-transfer or other genuine blockers and an actionable path.

- Coordinate account creation, profile writes, identity binding, state changes, erasure and dependent job producers using appropriate transactional constraints, locking or version checks. Recheck the target and its state at commit; duplicates and competing requests must have defined safe outcomes, never recreate data or repeat destructive effects against a new account.
- Commit database effects atomically where possible. For external files, downstream systems and other non-transactional work, persist minimal recoverable work and retry idempotently using the approved existing mechanism. Track success/failure and required completion conditions; do not report final erasure while required cleanup remains pending. Add a dedicated process only if actual needs justify it.
- Define backup restore reconciliation, including a justified minimal erasure record or other trustworthy mechanism that survives restoration for the required interval. Do not restore a deleted account, stale session or erased data into an accessible service. Rehearse using isolated synthetic data.
- Record a minimal safe audit event for sensitive operations: authorized actor/target references where justified, operation, outcome, reason category, time and correlation reference. Restrict access and retention; omit tokens, sensitive profile content, export contents, raw credentials and unnecessary identifiers from logs/metrics/error reporting. Ensure retained audit does not become an undocumented shadow profile.

### 6. Implement account data access/export if selected

Determine separately the product's self-service export, applicable access/portability rights and verified support process. An export feature does not necessarily satisfy every legal right; do not prescribe universal scope or deadlines. Review applicable law and privacy notices against the actual data inventory and operating policy.

Use verified ownership, fresh authentication for sensitive export and scoped queries. Include the approved personal-data categories and suitable machine-readable formats (for example JSON or CSV), with authorized files if required. Protect third-party rights; do not expose other users' private records, report identities, staff-only evidence, tokens or internal secrets. Apply contextual redaction and review where needed rather than indiscriminate database dumps.

Bound resource use, deduplicate repeated requests and define consistent snapshot/authorization semantics. For asynchronous exports, protect temporary artifacts with an owner-scoped download authorization, short approved expiry, revocation and reliable cleanup; never place them in public static storage or use a permanent bearer link. Use private non-cacheable responses. Recheck eligibility at generation and delivery and handle concurrent deletion or access changes safely.

### 7. Integrate with existing delivery and verification

Keep account functionality and test fixtures in the approved application/domain boundary. Use existing scripts and test tiers. Build without credentials, database or provider access; DB-free smoke may verify safe UI/unavailable behavior without bypassing identity. Use deterministic synthetic identities and isolated approved databases/storage for persistence, concurrency, failure and restore tests; use an approved test provider for actual interoperability. Do not introduce a live-auth bypass or run destructive tests against working or production data.

Review the product's account settings, notices, privacy/support process, retention policy and operational recovery before release. If [PWA](pwa-foundation.md) or [Analytics & Consent](analytics-consent.md) is selected, preserve private cache and telemetry boundaries during account changes; never send export data, identifiers, tokens or sensitive URLs to analytics. Exclude private account pages from public indexing per the SEO rules.

## Alternatives and constraints

- A staff-only or invitation-based product may delegate credentials and enrolment to its provider and restrict account changes to approved staff/support workflows. It still needs correct authorization and an applicable data-disposition policy.
- A product with no persistent local profile may need only provider identity and session handling; do not create a local account table solely to satisfy this plan.
- Deactivation, erasure, anonymization, retention and re-registration are distinct choices. Do not prescribe a cooling-off period, fixed legal retention duration, universal moderation model, tombstone table, export worker or global identity deletion. Adopt only approved mechanisms justified by the actual product and applicable legal obligations.
- The product owner and relevant specialist review decide jurisdiction, basis, rights, exceptions and retention. This plan is not legal advice or a production privacy policy.

## Acceptance criteria for an adopting project

Apply the scenarios relevant to selected features; document inapplicable cases and why.

| Verification                                                             | Expected result                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit: identity binding and lifecycle transitions                         | Stable verified provider binding; no email-only linking, forbidden state transitions, invalid field changes or privilege escalation.                                                                                                                |
| Unit/integration: ownership, fresh authentication and request protection | Anonymous, wrong-owner/tenant, insufficient staff permission, forged identities, stale reauth and invalid origin/CSRF fail before effects; outage fails closed.                                                                                     |
| Integration: provisioning and concurrency                                | Duplicate callbacks create one approved account; competing provisioning, linking, mutation and erasure observe authoritative state; retries cannot recreate a deleted account or affect a replacement account.                                      |
| Integration: erasure and dependencies                                    | Actual domain-service execution resolves all inventoried relations, files and derived data per policy; failure rolls back or leaves recoverable pending work; retry is safe and completion is truthful.                                             |
| Integration: invalidation and re-registration                            | Previously issued credentials and queued operations cannot restore access or data across affected instances; policy permits or rejects a truly fresh sign-in as specified; retention/marker expiry cannot reopen a replay window.                   |
| Integration: data retention, export and recovery                         | Approved retained data is access-restricted and expires; export excludes unauthorized data, expires and is revoked on policy change; restoring an isolated backup cannot resurrect erased data or credentials.                                      |
| Component/E2E: settings and confirmation                                 | Desktop/mobile accessible profile, confirmation/cancel, fresh-auth return, expiry/failure and recovery; unauthorized controls and ordinary restricted capabilities are not exposed.                                                                 |
| E2E: selected lifecycle and sessions                                     | Approved registration/profile/deactivation/erasure/export flow persists correctly; direct bypass, repeat action, stale tabs, second session and account switching cannot regain access; restricted users retain only their approved rights pathway. |
| Release and privacy verification                                         | Actual selected provider, including chosen federated logout, independently verified on approved test identities; DB-free smoke safe, isolated runtime/fixtures used, no personal data in telemetry, private caches or public indexes.               |

Run the existing quality gate, native build and applicable approved release validation for an actual implementation. Record verification evidence and unexecuted checks in the relevant issue/PR, not in this blueprint. Selecting this plan does not establish that an adopting product has implemented its lifecycle or complied with legal requirements.

## References

- [OpenID Connect Core — claim stability](https://openid.net/specs/openid-connect-core-1_0.html#ClaimStability)
- [OWASP Authentication Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html)
- [OWASP Session Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)
- [OWASP Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html)
- [EU GDPR, Regulation (EU) 2016/679 (where applicable), especially Articles 5 and 12–22](https://eur-lex.europa.eu/eli/reg/2016/679)
