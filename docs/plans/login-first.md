# Login First Implementation Plan

## Purpose and applicability

This is an optional blueprint for a closed Next.js App Router application, such as an administrative panel, staff portal or private workspace. Select it only when the project brief requires authentication before access to the application. Extend the [Web Foundation](web-foundation.md); do not make this policy a default for public products.

Login First defines the access boundary, not the identity provider or the permission model. It can be used with [Google Authentication](auth-google.md), [Keycloak Authentication](auth-keycloak.md) or another approved authentication mechanism. An authenticated identity is not automatically entitled to every resource or action. Define account admission and resource authorization separately; detailed RBAC design is a separate scope.

## Prerequisites

- Agree on the application's trusted external origin, private route inventory, explicitly public exceptions, account admission policy, default landing page, session lifetime and logout semantics.
- Select an identity/session mechanism that supports authoritative server-side session validation and the required revocation behavior. Agree on an isolated test identity boundary, synthetic users, allowed data and test-only environment.
- Identify whether the product is entirely private or deliberately includes a public section. For a mixed product, identify the private boundary explicitly; do not accidentally convert its public pages into Login First.
- Follow [Environment Configuration](../agents/environment.md), [Testing](../agents/testing.md), [Build and Runtime](../agents/build.md) and [Technical SEO](../agents/seo.md). This plan does not authorize provider configuration, external service access, database operations or deployment.

## Implementation sequence

### 1. Classify routes before developing the private shell

Maintain a small, reviewable server-owned route policy. Default to protected for application pages, data and actions; new or unclassified functionality must not silently become public. Classify by normalized path and, where relevant, method. The following paths are illustrative; adapt them to the approved application and selected authentication library.

| Route class                      | Examples                                                                            | Anonymous behavior                                                                                                                   |
| -------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Private pages                    | Root, dashboard, settings, deep links                                               | Redirect to the login entry; do not render private content.                                                                          |
| Private data and operations      | Route Handlers, Server Actions, downloads, previews                                 | Reject with the appropriate non-success response; do not expose data or execute mutations.                                           |
| Authentication flow              | Login entry, exact sign-in/callback endpoints, safe auth-error and signed-out pages | Permit only the required flow; enforce its own state, CSRF, token and method checks.                                                 |
| Logout                           | Approved sign-out initiation and any logout callback                                | Sign-out initiation is a protected, CSRF-safe mutation; signed-out landing and protocol callbacks follow their explicit trust rules. |
| Public assets                    | Non-sensitive static chunks, fonts, login assets, favicon                           | Serve only intentionally public resources. Never put private files in public static directories.                                     |
| Operational endpoints            | Explicit minimal liveness/readiness endpoints                                       | Only approved network/service callers or intentionally public, non-sensitive health output. Never exempt all API paths.              |
| Other intentionally public pages | Approved legal/help pages or public section                                         | Serve only when the brief requires them; no private shell or data.                                                                   |

Do not exempt broad prefixes that contain application data. Check actual framework-generated routes, image optimization, route groups, rewrites, nested segments and alternate request forms. Keep machine-to-machine authentication and external webhooks independently authorized rather than redirecting them into browser login.

### 2. Implement the entry flow and private shell

Use a neutral public root layout for theme, identity and accessibility; separate the login/error/signed-out experience from authenticated navigation. A protected layout may coordinate the visual shell, but it is not the security boundary: subsequent client navigation can reuse layouts. Require server validation before reading private data or rendering private HTML, metadata or React Server Component payloads.

- For an anonymous navigation to a protected page, redirect server-side to a login entry with a validated return destination. Do not render a private page then hide it after hydration, or use a client-only session check as protection.
- Choose either a minimal accessible login screen (multiple providers, explicit login/retry) or a top-level redirect to the selected identity provider. Preserve the authentication library's protocol safeguards; do not initiate sign-in or mutate session state through incidental prefetch.
- Preserve correct loading, keyboard, touch and focus behavior from the web foundation. A denied or unavailable state shows a safe message and a deliberate retry or sign-out action; never expose a private menu before admission.
- After a verified callback, establish the application session, check admission and navigate to the approved return destination or default landing page. Authenticated but unauthorized actors see a forbidden state, not a login loop.

### 3. Validate return destinations and avoid loops

Prefer a server-owned destination ID or a validated local application path. Capture only a safe page-navigation destination, not an API, mutation, auth callback, error or logout route. Parse against the configured trusted origin, require an allowed application path, and reject absolute external URLs, protocol-relative URLs, backslashes, control characters and ambiguous encoded or normalized variants. Use the validated canonical path and only permitted query parameters; do not preserve secrets or raw callback parameters. Reject unknown or invalid destinations to the approved default page.

Validate at both initiation and consumption; the destination is not proof of authorization. Recheck access after login. Never derive a trusted origin from arbitrary Host or forwarded headers; only trust an explicitly configured proxy boundary. Keep the local return destination distinct from protocol callback URLs, OAuth state and OIDC post-logout destinations.

The login, required callback, safe error and signed-out paths must not recursively trigger login. If login fails, is cancelled or returns an unusable session, stop the automatic flow and expose a safe retry. Prevent automatic replay of a non-idempotent request after reauthentication.

### 4. Enforce access at the server boundary

Centralize verified session/admission checks and reusable resource-level authorization in a server-only service or Data Access Layer (DAL). Return only the minimum authorized data to components, for example through DTOs. Use Next.js Proxy (Middleware in older versions) optionally for early navigation redirects and coarse route checks; Proxy, layout, hidden navigation and client state are defense-in-depth, not substitutes for authoritative server checks.

| Request                         | Missing or invalid session                                                                    | Valid but insufficient permission                                     |
| ------------------------------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Private page navigation         | Redirect to the approved login entry.                                                         | Render a safe forbidden or deliberately concealed not-found response. |
| Private API/read/write/download | 401 with a stable, non-sensitive response.                                                    | 403, or 404 under an explicit resource-concealment policy.            |
| Server Action                   | Return a safe unauthenticated failure or controlled login flow without performing the action. | Reject without performing the action.                                 |

Check every protected page at its data access boundary, every Route Handler and every Server Action independently, including requests not generated by the UI. Resolve actor identity and permissions on the server; never trust a client-supplied actor ID, role, injected header, hidden form field or mere cookie presence. Verify resource ownership/tenant boundaries and method permissions before reading or mutating. Preserve CSRF/origin protections for cookie-authenticated mutation endpoints. Use additional upstream controls only as defense-in-depth.

If required configuration, session verification or authorization services are unavailable, fail closed. Distinguish invalid credentials (401), denied admission/permissions (403) and an unavailable dependency/configuration (safe 503 or equivalent typed failure). Never substitute a privileged demo user, skip authentication in production, or redirect endlessly when the provider is unavailable.

### 5. Define session transitions, logout and privacy boundaries

Use the selected provider/session plan for secure cookies, expiry, refresh and revocation. At session expiry or revocation, private reads and writes must immediately follow the agreed server-side invalidation policy. Handle concurrent requests and session loss without unauthorized writes or infinite retries. Keep the current safe page destination for a deliberate re-login; do not replay failed writes automatically.

Sign-out invalidates the application's session according to its selected strategy and clears session-specific client state and private cached data. Choose local-only or federated logout explicitly. For Keycloak and other SSO providers, follow the selected provider plan for RP-initiated logout and back-channel invalidation if selected; document cross-application effects and bounded failure behavior. A signed-out landing page must not immediately initiate SSO again, and a failed provider logout must not restore the local session. Do not claim global logout when only a local session was cleared.

- Prevent private HTML, RSC responses, APIs, downloads and login/callback/logout responses carrying session or private data from being stored in shared caches. Use non-cacheable private responses where appropriate; avoid static generation of user-specific data. Scope any authorized server-side caching to the actor and permission boundary, with explicit expiry/invalidation.
- Ensure browser back/forward, client navigation, prefetch, account switching and stale tabs cannot regain private content after logout; revalidate before exposing private data and clear/invalidate application-owned cached state.
- Exclude private routes from public indexing and sitemap; use the approved noindex response/metadata policy. Robots directives are not access control.
- If [PWA](pwa-foundation.md) is selected, cache only deliberately public, non-sensitive assets and a neutral offline fallback by default. Do not cache private responses, session data, auth endpoints or queued mutations for later replay. If [Analytics & Consent](analytics-consent.md) is selected, do not send identities, tokens, private URLs or sensitive record data to analytics. Consent is independent of authentication.

### 6. Integrate with the existing delivery and verification model

Keep the existing project scripts and application-specific environment conventions. Build without credentials, provider calls or database access. DB-free smoke may verify a neutral login/error response or expected unavailable response and public assets without ever bypassing the private boundary. Configure the actual authenticated runtime through approved private environment values.

Use deterministic isolated fixtures for automated tests; never introduce a production-traversable auth bypass. For release-level validation, use the verified artifact, explicitly approved test identities and isolated staging-test resources. Validate real provider interoperability and logout separately with the selected provider, not by sending synthetic traffic to production. No new framework, dependency, repository or infrastructure is implied by this plan.

## Alternatives and constraints

- A public product with protected account routes uses the same server-side guard principles, but not an application-wide Login First policy.
- A separate private application or subdomain may simplify its trust boundary; do not create one merely to implement this plan. Shared identity does not imply shared application sessions or permissions.
- An upstream identity-aware gateway can add another boundary, but the application must still enforce its server-side session, admission and resource policies. Do not assume gateway headers are trusted without an explicit authenticated boundary and prevention of direct bypass.
- Identity provisioning, provider-specific callbacks, detailed RBAC and full offline access are separate approved scopes. Do not require the reference project's demo routes, hard-coded paths or provider-specific infrastructure.

## Acceptance criteria for an adopting project

| Verification                                                           | Expected result                                                                                                                                                                                                     |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit: route classification, normalized path/method, matcher exceptions | Protected by default; only intentional exceptions are public; nested, encoded and alternate requests cannot bypass the policy.                                                                                      |
| Unit: return destination and state transitions                         | Safe deep links are retained; external, protocol-relative, encoded ambiguous, auth/API and unauthorized targets are rejected or safely fall back; no redirect cycles.                                               |
| Unit/integration: server authorization                                 | Missing, invalid, expired or revoked session, forged actor/role, wrong tenant/resource, insufficient permission, invalid CSRF/origin and dependency outage deny access before any read/write.                       |
| Component: public and private shell                                    | Anonymous/error/signed-out views contain no private navigation or data; login/retry and denied states are accessible on desktop and mobile.                                                                         |
| E2E: anonymous access and successful login                             | Direct root/deep link and client navigation reach login without leaking private HTML/RSC or private metadata; approved callback restores an authorized destination. Public exceptions and assets work as specified. |
| E2E: direct access bypass attempts                                     | Direct API/download/action requests, RSC/prefetch requests and alternate paths fail without leaking data or changing persistent state; authenticated authorized actors can perform approved operations.             |
| E2E: expired session and failures                                      | Session loss while navigating or mutating, callback cancellation/error, missing configuration and provider outage fail closed; forbidden actors do not loop into login; recovery is deliberate.                     |
| E2E: sign-out and switching accounts                                   | Logout invalidates the selected session(s); back/forward, stale tabs, refresh and account switch cannot regain private data; selected federated behavior is verified independently.                                 |
| Release privacy checks                                                 | No shared caching of private responses, no private sitemap URLs, applicable offline/analytics boundaries hold. DB-free smoke remains safe; real authorized E2E uses an isolated target.                             |

Run the applicable existing quality gate and native build, plus approved release validation for an actual implementation. Record actual evidence and any unexecuted checks in the relevant issue/PR. This documentation does not establish that a selected product has implemented or verified Login First.

## References

- [Next.js Authentication guide](https://nextjs.org/docs/app/guides/authentication)
- [Next.js Proxy guide](https://nextjs.org/docs/app/getting-started/proxy) and [Proxy file convention](https://nextjs.org/docs/app/api-reference/file-conventions/proxy)
- [Next.js Mutating Data](https://nextjs.org/docs/app/getting-started/mutating-data)
- [OWASP Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html)
- [OWASP Unvalidated Redirects and Forwards Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Unvalidated_Redirects_and_Forwards_Cheat_Sheet.html)
