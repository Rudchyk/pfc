# Admin Panel Foundation Implementation Plan

## Purpose and applicability

This is an optional blueprint for an administrative or operator-facing Next.js App Router interface. Select it only when the product brief requires privileged administrative workflows. Extend the existing [Web Foundation](web-foundation.md) rather than recreating its Next.js, React, TypeScript, MUI, theme, navigation, feedback, error handling, identity or test infrastructure.

An admin panel is not inherently a separate application or deployment. It is a protected interface for explicitly approved business operations. Authentication, [Login First](login-first.md), [RBAC](rbac.md) and [Internationalization](i18n.md) remain independent policy choices. The product's data, roles, CMS, dashboards and operational workflows are not universal PFC features.

## Prerequisites

- Agree on the administrative use cases, audience, entities, allowed operations, role/capability matrix, data sensitivity, audit needs and supported devices. Define what staff may not do, including destructive or irreversible actions.
- Identify the existing web foundation, application boundaries, canonical data owners, schema/migration ownership, service interfaces and approved deployment/runtime. Decide whether the admin uses an existing application or a separate runtime; do not create another application by default.
- Agree on authentication/admission, permission revocation, operational access and test identities. Choose the applicable [Google](auth-google.md) or [Keycloak](auth-keycloak.md) plan if using Auth.js with that provider; another approved identity mechanism is valid.
- Follow [Environment Configuration](../agents/environment.md), [Database](../agents/database.md), [Content Import](../agents/content-import.md), [Testing](../agents/testing.md), [Build and Runtime](../agents/build.md) and [Technical SEO](../agents/seo.md). This plan does not authorize provider configuration, DB operations, production data access or deployment.

## Implementation sequence

### 1. Select the application and data boundary

| Topology                                               | Appropriate when                                                                                                       | Constraints                                                                                                                                                                                      |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Protected route group in an existing app (e.g. /admin) | Related public/account and staff workflows share runtime, data and delivery.                                           | Isolate privileged routes, server services and navigation; public routes retain their own access and indexing policy.                                                                            |
| Separate workspace app (e.g. apps/admin)               | Independent origin, release cadence, staff session or runtime isolation is justified.                                  | Reuse approved workspace packages and root tooling; give the app its own runtime configuration, identity/session boundary, artifact and deployment selection.                                    |
| Shared admin for several products                      | The brief intentionally groups related small products or independently hosted public fronts under one staff interface. | Keep explicit product/tenant scopes, per-product contracts and source-of-truth ownership; isolate unauthorized products and credentials; do not assume one global role grants access everywhere. |

Keep one authoritative owner for each domain model, migration stream and mutation. Reuse existing server-side contracts/domain services where the application boundary permits, or access independently owned services via their authenticated and authorized APIs. Do not duplicate schemas, business rules or writable copies of a product's data merely because its public frontend is separate. A static public frontend may consume a published read model or an approved API; the admin does not need to share its runtime. Choose publication/synchronization and failure handling explicitly if data must cross boundaries.

A separate app belongs in the selected repository/workspace where justified; independent products need not be moved together merely to share an admin interface. Follow the canonical app-selector build, delivery and environment conventions for each actually selected app. Reuse existing shared packages where they exist; extract common code only when a real second consumer and stable boundary justify it.

### 2. Establish the protected admin shell

Use the approved App Router layout and web UI foundation. Keep a neutral login/error/signed-out shell outside the privileged navigation. Before sending protected page data, metadata or React Server Component output, resolve the verified actor server-side and enforce the required admission/permission. For a fully closed staff app apply Login First if selected; for an admin route in a public product apply the same principles only to the protected boundary.

- Reuse the existing MUI theme, color scheme, fonts, identity, notifications, page-level/route-level loading and error recovery. Do not start a second design system or override shared styles merely for admin pages. A distinct app may define its approved theme/identity without changing the public frontend.
- Use a single navigation catalog containing stable section IDs, routes, labels, optional group/icon and required capability. Derive visible links from server-verified permissions; avoid separate divergent menus. Show the active route, including detail/edit subroutes; provide meaningful page headings and breadcrumbs where useful.
- Use an accessible persistent desktop sidebar or appropriate equivalent, a temporary mobile drawer and a header containing only needed controls (account, sign-out, theme, language if selected). Support keyboard navigation, focus restoration, skip link, clear active state and touch targets. Close the temporary drawer on navigation, Escape and backdrop dismissal as appropriate.
- Select a real useful landing page: operational queue, overview, authorized first section or a dashboard only if the brief requires metrics. No empty dashboard cards, fabricated counters or compulsory analytics charts. Dashboard queries obey the same access restrictions as their underlying records.
- If the actor has no permitted section, show a safe access-denied state with a sign-out path. Do not loop to login or silently grant a default role. Provide a controlled recovery when access expires or the identity service is unavailable.

Use a single shared page/content shell for spacing, heading, actions and section feedback. Render route-specific content only where needed; keep forms, dialog focus management and async states consistent with the web foundation.

### 3. Define listing, filtering and pagination contracts

Start with the actual administrative work queue, not a generic CRUD generator. Design a small, reusable list/page contract: approved columns, row identity, sortable fields, permitted filters, actions, current scope and pagination. Use MUI Table and existing form controls for ordinary data; consider MUI X Data Grid only if real requirements warrant it and the owner approves the dependency, edition/license and compatibility.

| Concern          | Recommended baseline                                                                                                                                                                                                                            |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Filter/search    | Typed allowlist, bounded strings and filter values, clear/reset, explicit empty-result state; debounce expensive live searches and cancel or ignore superseded responses.                                                                       |
| Sorting          | Allowlist field and direction; deterministic secondary stable key for ties, no unvalidated SQL fragments.                                                                                                                                       |
| Pagination       | Server-side filtering/sorting/pagination for unbounded data; bounded page size, validated page/cursor and stable ordering. For small explicitly bounded catalogs client-side handling may suffice.                                              |
| State            | Use URL query parameters for non-sensitive shareable list state where useful; preserve state when returning from details, reset page when filters change, correct invalid/out-of-range pages deterministically.                                 |
| Responsive table | Prioritize necessary columns; use controlled horizontal scrolling or an intentionally equivalent mobile list, preserving required information and actions. Use semantic headers, accessible sort state, labels, row actions and keyboard focus. |

Keep one authoritative query model; convert between any zero-based UI pagination and the documented server/API indexing once. Use offset pagination for simple bounded collections and cursor pagination when scale or stable traversal requires it; do not implement both by habit. Count and fetch only authorized resources using the same filters/scope; avoid leaking total counts from another tenant or role. Add targeted indexes through approved migrations if measurements justify them.

Handle first load, refresh, empty collection, no filter matches, unavailable/forbidden, retry and stale responses distinctly; do not show an empty table as if a failed query succeeded. Handle deletion of the last item on a page without abandoning the user on an invalid page. Do not fetch all records to the browser simply to hide or filter unauthorized rows.

### 4. Implement forms and domain operations

Describe operations for each entity in the brief; not all entities need full create/read/update/delete. Use a page for complex or deep-linked edits, a dialog or inline form for bounded operations when suitable. Reuse existing MUI controls and accessible form/error patterns. Define one approved input schema or equivalent contract per operation, with shared field/domain validation where safe. Client validation is feedback, not authority: validate every submission on the server, including malformed types, lengths, enum/ID values, file limits and cross-field rules.

Use Server Actions or Route Handlers according to the existing architecture; avoid maintaining two implementations of the same operation. Keep domain logic, authorization, transaction and persistence server-side, with minimum safe DTOs crossing to the client. Allowlist writable fields to avoid mass assignment; derive actor and tenant from verified context. Apply [RBAC](rbac.md) at the page, operation and resource/data boundary, and recheck current authority on each request; neither a hidden control, a layout nor Proxy alone protects an operation.

- Distinguish create, read, edit, publish/archive/delete and export permissions where applicable. Use transactions/constraints for integrity; avoid turning every status change into an unrestricted generic update. Protect nested and bulk operations individually.
- Use stable pending state and prevent unintended duplicate submission; use server-side idempotency or concurrency checks when retries, duplicate actions or conflicting edits matter. Surface conflict instead of silently overwriting newer data; preserve unsaved valid input and offer safe recovery.
- Show field-level validation, form summary and safe expected error messages; retain data after correctable failures. Do not display exception traces or credentials. Report success only after authoritative completion; refresh affected lists/detail data and permitted caches. Optimistic updates, if justified for reversible operations, must reconcile on failure without restoring unrelated concurrent changes.
- For high-impact actions show the exact target, scope, effect and recoverability, including bulk count. Require explicit confirmation through accessible dialog or a deliberate workflow; use recent authentication/second approval when selected. Prefer archive/disable/restore when required by the domain; do not substitute soft-delete for a mandated deletion policy. Confirmation is not permission: recheck actor, resource and current state on the server before committing.
- Warn about unsaved changes when leaving a meaningful editing flow; do not trap users on harmless navigation. Support abort/retry where safe. Never automatically replay a failed destructive mutation after reauthentication.

For media or imports, validate authorization and size/type/content at the actual upload/processing boundary, keep non-public assets protected, and follow applicable approved content workflows. CMS, rich-text editor, publishing previews, translation management, media storage and data import/export are feature-specific modules, not required in every admin.

### 5. Integrate identity, operational safety and privacy

Use the selected authentication/session library with explicit callback, logout and recovery policy. If Auth.js and Keycloak are selected, follow their provider plan for stable identity mapping, verified session claims, local or federated logout and back-channel invalidation where selected. If a separate staff application is used, do not share public application session secrets/cookies or silently promote a public account. A shared staff identity provider does not imply common application roles.

Apply permissions to all data paths, including dashboard aggregates, row actions, filters/counts, direct API calls, Server Actions, preview links, download/export and background tasks. Revalidate active sessions according to the approved revocation budget; adapt menu and form state on permission changes and clear private caches. For multiple products, resolve the selected product from authoritative server context and check it independently at each resource/action boundary; never trust a product selector as authority.

Protect mutations against CSRF where applicable; validate origin and identity through the chosen framework/provider. Return safe unauthenticated, forbidden, conflict, invalid-input and unavailable outcomes. Log approved privileged mutations and denied security-relevant events with actor, resource, operation, outcome, timestamp and correlation information; minimize sensitive data and define access/retention separately. Do not log tokens, credentials, full private payloads or raw personal information unnecessarily.

Apply noindex metadata and response policy for the admin; exclude it and protected URLs from public sitemap/alternates. Authentication, not robots directives, is the boundary. Prevent shared caching of protected responses, cross-actor or cross-product cache reuse and accidental publication of drafts. Private admin analytics, PWA installation/offline functionality and localization are optional separate choices. If selected, follow [Analytics & Consent](analytics-consent.md), [PWA Foundation](pwa-foundation.md) and [Internationalization](i18n.md); never cache private HTML, API data or queued privileged mutations for offline replay by default.

### 6. Integrate delivery and testing

Reuse the canonical root quality gate, existing tests, native build and target-compatible artifact workflow. If a distinct admin app is selected, register it through the existing app-selection/build/runtime and release contracts; build the chosen workspace without real credentials, provider calls or database access. DB-free smoke can demonstrate public identity, login/error or expected unavailable boundary, never a synthetic privileged bypass. Real staff CRUD/provider/revocation checks require approved isolated test identities and staging-test data with schema baseline safeguards.

Choose a small representative workflow from the brief to prove the shell, list and form patterns before abstracting additional features. Add unit tests for permissions, query parsing and form contracts, component tests for accessible UI states, integration tests for actual domain/data mutations and release E2E for the adopted admin flows. Run applicable Lighthouse accessibility/best-practice checks on safely selected routes; do not relax admin access control for an audit.

## Alternatives and constraints

- Keep a handful of protected settings pages inside an existing app if this meets the brief; a distinct admin shell, full CRUD dashboard or separate deployment is unnecessary.
- Reuse the existing MUI primitives and shared domain code; avoid introducing a generic admin framework, universal data table, UI library, form manager, charting package or CMS dependency without proven requirements and approval.
- Admin topology, feature modules, audit/retention, staff onboarding, infrastructure, identity provider, publication pipeline and account lifecycle are separate product decisions. The plan does not mandate any specific role names, data entities, administrator routes, domain, API strategy or shared database.
- Do not copy demonstration TODO features into an admin, fork the web foundation or introduce a second lockfile/repository solely for this plan.

## Acceptance criteria for an adopting project

| Verification                               | Expected result                                                                                                                                                                                                         |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit: menu and policy projection           | Only approved sections/actions appear for the actor; unknown routes/capabilities deny; active route and product scope resolve correctly.                                                                                |
| Unit: list/query and form contracts        | Invalid fields, sizes, IDs, filters, sort and pagination rejected or normalized as specified; deterministic ordering and server validation; no mass assignment.                                                         |
| Component: shell and navigation            | Desktop/mobile navigation, active route, keyboard and focus behavior, theme, accessible controls and signed-out/error/forbidden states work without leaking privileged content.                                         |
| Component: lists and forms                 | Loading/empty/no-match/error/retry states, pagination, filters, sorting, correct disabled/pending actions, accessible field errors, conflict and destructive confirmation/cancel work; preserve input when appropriate. |
| Integration: data and operation boundaries | Authorized CRUD/status operations succeed; invalid, stale, duplicate and unauthorized writes fail safely; transactions, constraints, scoped queries, totals and audit behavior match the brief.                         |
| E2E: admin workflow                        | Authorized synthetic actor completes representative list/detail/create/edit and approved destructive/archive flow; query state, refresh/persistence and mobile behavior work; cancel causes no mutation.                |
| E2E: negative authorization                | Anonymous, revoked, wrong-role and wrong-product/tenant actors cannot obtain private HTML/RSC, data, exports or perform direct mutations; forged IDs/fields and stale UI do not bypass guards.                          |
| E2E: recovery and accessibility            | Dependency failure, validation, conflict, logout and permission revocation recover safely; keyboard navigation/dialog focus and responsive lists meet agreed acceptance criteria.                                       |
| Release verification                       | Existing quality gate and native build pass; DB-free smoke remains fail-closed; actual artifact E2E uses approved isolated resources; selected accessibility/Lighthouse and noindex/cache policies hold.                |

Record actual evidence in the adopting issue/PR, not the README or this plan. This blueprint alone does not establish an implemented or production-ready admin panel.

## References

- [Next.js Authentication](https://nextjs.org/docs/app/guides/authentication)
- [Next.js Forms](https://nextjs.org/docs/app/guides/forms)
- [Next.js Error Handling](https://nextjs.org/docs/app/getting-started/error-handling)
- [Next.js Mutating Data](https://nextjs.org/docs/app/getting-started/mutating-data)
- [MUI Drawer](https://mui.com/material-ui/react-drawer/)
- [MUI Table](https://mui.com/material-ui/react-table/)
- [MUI Dialog](https://mui.com/material-ui/react-dialog/)
- [OWASP Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html)
