# Keycloak Authentication Foundation Implementation Plan

## Purpose and applicability

This is an optional blueprint for a Next.js App Router application using Auth.js (`next-auth`) and a centrally managed Keycloak OpenID Connect (OIDC) identity provider. Select it only with the project owner's approval. It extends the [Web Foundation](web-foundation.md). Use [Google Authentication](auth-google.md) as a sibling provider pattern, not an additional requirement.

Keep three independent decisions: Keycloak is the identity provider; Login First determines whether anonymous visitors may access a page; role/capability policy determines what an authenticated actor may do. Keycloak is suitable for public or private applications, and Login First does not require Keycloak. Do not grant application access or administrative privileges merely because an identity exists in a realm. Hosting, provisioning and operating Keycloak, staff management, exhaustive RBAC implementation and machine-to-machine authentication are separate scopes.

## Prerequisites

- Agree on the identity boundary, realm ownership, environment isolation, product/client names, permitted users, account provisioning, claims and session/federation policy. Decide which routes remain public, whether local user records are needed, and whether a separate API accepts bearer tokens.
- Review the installed Next.js docs and current compatible Auth.js/Keycloak versions and advisories. Select and pin exact application dependencies; obtain explicit approval for prerelease dependencies. Check the installed Keycloak server documentation, as UI options and supported features vary by version.
- Agree on effective idle and absolute lifetimes, revocation latency, refresh rotation, MFA/reauthentication requirements and expected behavior during provider outages. Define who owns the provider's operational availability.
- Follow [Environment Configuration](../agents/environment.md), [Database](../agents/database.md), [Testing](../agents/testing.md) and [Build and Runtime](../agents/build.md). Opening this plan does not authorize database operations, provider changes, live tests or deployment.

## Implementation sequence

### 1. Select the realm and register an OIDC client

A realm is an identity/security boundary, not a DNS domain or an application role. Reuse an approved organizational realm for applications that intentionally share identity and SSO; use different realms or instances where identities, administrative trust or isolation requirements differ. Do not create a realm per application merely out of habit, or assume one realm for every product. Separate non-production and production identities, clients and secrets; a non-production client must not be able to impersonate a production application.

For each Next.js server-side relying party (RP), register a dedicated OIDC client within the chosen realm:

| Setting                         | Recommended baseline                                                                                                                                  |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Client type                     | OpenID Connect, dedicated application/client ID.                                                                                                      |
| Client authentication           | Enabled (confidential web client). Keep credentials on the server; do not grant realm administration permissions.                                     |
| Standard flow                   | Enabled for authorization-code login. Require PKCE S256 when supported by the selected Auth.js version and realm/client policy; verify compatibility. |
| Other flows                     | Disable implicit, direct access grants/password flow, service accounts and other unneeded grants. Separate service clients if independently approved. |
| Valid redirect URIs             | Exact approved callback URLs; no wildcard across paths, hosts or environments.                                                                        |
| Valid post-logout redirect URIs | Exact approved signed-out destination/callback when federated logout is selected.                                                                     |
| Web origins                     | Leave empty unless cross-origin browser access is needed; then allow exact origins, never `*`.                                                        |
| Client scopes/mappers           | Minimal OIDC scopes and explicit audience/claims only where required by the selected product. Avoid broad role mappings.                              |

Use `openid` and add `profile` / `email` only when needed. Do not request `offline_access` merely to keep an ordinary browser session alive. Configure enrolment, account recovery, MFA, group/role assignment and assurance policy at the approved provider boundary, not via a parallel password form in the Next.js client.

Register the external browser origin, not the internal container address. Example placeholders for the default Auth.js callback path and optional RP-initiated logout landing page:

| Environment           | Callback URI                                          | Post-logout URI                       |
| --------------------- | ----------------------------------------------------- | ------------------------------------- |
| Development           | `http://localhost:3000/api/auth/callback/keycloak`    | `http://localhost:3000/signed-out`    |
| Isolated staging/test | `https://test.example.com/api/auth/callback/keycloak` | `https://test.example.com/signed-out` |
| Production            | `https://app.example.com/api/auth/callback/keycloak`  | `https://app.example.com/signed-out`  |

Change origin, scheme, port, base path and callback registration together. Loopback HTTP is only for explicitly approved local testing. Require HTTPS for real public/private deployments and verify the exact emitted URLs on the target release.

### 2. Establish issuer, discovery and runtime configuration

Use the realm issuer, for example `https://identity.example.com/realms/example-realm`, not a realm console, server root or client ID. Discovery is at the issuer's `/.well-known/openid-configuration`. Verify the metadata's issuer is identical to the expected configured issuer and that authorization, token, JWKS and optional end-session endpoints are trusted and reachable from the appropriate browser/runtime. Never derive the issuer or JWKS URL from an unverified token or request parameter.

Configure Keycloak's canonical hostname and context path through the approved infrastructure procedure. Behind proxies or with internal DNS/backchannel access, preserve the same issuer and TLS validation; never introduce an alternative issuer, disable TLS checks or trust arbitrary forwarded hosts to work around reachability. Prevent direct bypass of trusted proxy boundaries.

Use the consuming application's private runtime environment, following the canonical app-specific templates. Standard v5-style Auth.js names:

| Variable               | Purpose                                                                                                                                                |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `AUTH_KEYCLOAK_ISSUER` | Exact approved realm issuer.                                                                                                                           |
| `AUTH_KEYCLOAK_ID`     | Dedicated OIDC client ID.                                                                                                                              |
| `AUTH_KEYCLOAK_SECRET` | Confidential client credential.                                                                                                                        |
| `AUTH_SECRET`          | Independent cryptographically random Auth.js encryption/session secret (at least 32 random bytes), consistent across replicas of this app/environment. |
| `AUTH_URL`             | Approved external application URL when needed for deterministic callback generation, including custom base path if applicable.                         |
| `AUTH_TRUST_HOST`      | Enable only in a verified trusted host/proxy configuration when required by the library.                                                               |

If an existing product uses different approved variable names, map them explicitly to the provider options instead of maintaining duplicate aliases or breaking existing deployments. Do not share the public web app's Auth.js secret, cookie namespace or OIDC client with an independent staff application. No secret goes into `NEXT_PUBLIC_*`, Git, build artifacts, logs or browser session fields.

Validate the selected issuer/origin, complete credentials and approved runtime profile server-side. Reject invalid configuration, untrusted endpoints, wrong realm and explicit runtime missing required values without falling back to another environment. Build once without OAuth secrets, provider network access or database access. Preserve DB-free smoke behavior, with no authentication bypass or fabricated privileged actor. In a selected authenticated runtime, protected operations fail closed when configuration is missing. Public routes may remain available if the brief allows it.

### 3. Integrate Auth.js with the App Router

Reuse the existing framework, package manager, root lockfile and quality tooling. Keep one server-only `src/auth.ts` (or the consuming app's equivalent) with the built-in Keycloak provider and the existing Auth.js catch-all GET/POST handler. For a v5-style minimal JWT example:

```ts
import 'server-only';
import NextAuth from 'next-auth';
import Keycloak from 'next-auth/providers/keycloak';

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [Keycloak],
  session: { strategy: 'jwt' },
});
```

Export `GET` and `POST` from `handlers` at `src/app/api/auth/[...nextauth]/route.ts`. The snippet is not a complete token/session/authorization lifecycle; apply the remaining sections before exposing authenticated functionality. Confirm env inference against the selected package version, or pass explicit `clientId`, `clientSecret` and `issuer`. Do not handcraft authorization URLs, callback state/nonce or token exchange when the library manages them. Keep the applicable PKCE, state and nonce protections and CSRF defenses intact.

Initiate sign-in with the provider via the installed Auth.js API and a validated local return path. Use accessible loading and failure UI; allow a safe retry. The provider callback and safe error/logout routes must not be intercepted by generic login redirects or localization rewrites. Do not redirect API clients to the provider; use the agreed HTTP error contract. Login First route policy and UI are selected separately.

### 4. Validate identity and claims at the appropriate boundary

Distinguish the OIDC ID token (login assertion for the RP), access token (authorization credential for its intended resource server), refresh token (server-only renewal credential) and local Auth.js session. They are not interchangeable. Do not decode a JWT and trust its payload or accept an ID token as an API bearer token.

Use the provider/library's validated OIDC flow for login; require the expected issuer, intended client audience, lifetime and subject, and applicable nonce/authorized-party checks. If the application consumes an access token or derives application authorization claims from it, verify that token independently using the approved issuer's discovered keys or an approved introspection contract. Validate signature/algorithm, exact issuer, expected resource audience, expiration, not-before and token purpose; check authorized party where required. Require relevant claims, safe types and a non-empty subject. Use bounded key refresh/caching with key-rotation tests and fail closed when a token cannot be verified. Do not accept arbitrary Keycloak tokens issued for another client/API or use `azp` alone as a substitute for audience validation. Configure the explicit audience mapper for the intended resource when required; an access token's audience need not equal the frontend client ID.

Map `(issuer, sub)` to one stable local actor (and an immutable local user ID where persistent application accounts are needed). Profile name, username, email and group names may change. Never join existing accounts by email alone or reuse identifiers from another realm; an issuer migration needs an explicit, reviewed identity migration. If automatic local provisioning is allowed, enforce uniqueness and eligibility in a transactional idempotent operation. Reuse the existing DB lifecycle and no startup schema synchronization. Use the [Google Authentication](auth-google.md) plan's general account-linking safeguards if a second provider is actually adopted.

Map only approved claims to application permissions; reject unknown/malformed roles or missing required eligibility. For Keycloak client roles, use the application-specific claim/mapping contract; do not implicitly treat realm roles or realm administration roles as application privileges. A signed claim is not a guarantee of a current permission. Define how changes propagate within an approved revocation window. RBAC design, permission catalogue and resource ownership are separate from provider integration.

Use one server-only actor resolver and apply authorization independently at protected data access, Server Actions, Route Handlers and resource queries/mutations. A proxy/layout redirect is not the only guard. Browser IDs, roles and headers are never authoritative. Anonymous requests receive the agreed unauthenticated response; forbidden authenticated actions are denied. Return minimal session/DTO fields only; do not expose any token, secret or raw claims to browser code. Retain HttpOnly, secure-on-HTTPS, appropriate SameSite and host-local cookie protections. Never share auth cookies across unrelated domains or apps, even with one Keycloak realm.

### 5. Choose and implement the session and renewal lifecycle

Agree on whether local sessions are allowed to outlive access-token expiry. Select an explicit strategy rather than copying a fixed product lifetime.

| Strategy                                              | Appropriate when                                                                                                              | Trade-off                                                                                                                                                 |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| JWT with bounded lifetime, reauthentication on expiry | Simple identity-only app that does not require ongoing access-token use or immediate provider-driven revocation               | Less state, but local validity and provider SSO are different; define the maximum acceptable stale-access window.                                         |
| JWT with server-side renewal                          | An app needs continued provider access or periodically renewed trusted claims                                                 | Requires explicit refresh, concurrency, stale access and failure handling; stateless cookies alone do not provide distributed revocation or coordination. |
| Persistent server-side session/token record           | Central session control, immediate revocation window, coordinated refresh across replicas or higher-risk private applications | Additional DB schema, secure token storage, lookups and operational availability.                                                                         |

Auth.js does not automatically implement the full provider token rotation workflow. If continued provider validity is required:

- Capture the validated identity, expiry and approved claims at login, and keep access/refresh/ID tokens only within approved protected server-side storage (or encrypted HttpOnly Auth.js JWT where explicitly accepted). Prefer a server-side store for high-risk or distributed refresh flows. Never include provider tokens in the client-visible session callback. Do not persist unneeded tokens.
- Enforce the effective local expiry, provider token expiry and configured maximum session age independently. When appropriate, refresh before access expiry with a small bounded clock-skew margin. Use the trusted discovered token endpoint and confidential client authentication method; bound timeouts and retry behavior, with no cache or raw response logging.
- Verify renewed tokens and ensure issuer/subject and the intended audience remain appropriate. Replace rotated refresh tokens atomically, preserving an existing refresh token only when the provider legitimately omits a replacement and the chosen policy permits it. Recompute authorization claims; do not retain obsolete permissions.
- Coordinate parallel requests, tabs and replicas (for example, a per-session server-side lock plus versioned compare-and-set and a re-read of the winning token). Test rotation under simultaneous requests. Do not assume a process-local mutex or a callback on every render solves multi-instance races; prevent stale responses from resurrecting invalid or rotated sessions. Never extend a session indefinitely by refreshing.
- Handle expired/revoked refresh credentials, `invalid_grant`, changed identity, invalid/missing claims, provider downtime and storage failure explicitly. On unrecoverable failure, invalidate or mark the local session unusable, clear stale privileges and require reauthentication; deny protected operations. A temporary outage may preserve only a previously validated session within the explicitly approved lifetime/revocation policy, not extend it or grant stale rights beyond that policy. Avoid automatic redirect/retry loops. State the availability trade-off and test it.

Local session expiry, Keycloak SSO idle/max, access-token expiry and refresh-token rotation are distinct. Configure and document the effective limits and required current-session/eligibility checks. JWT cookie deletion alone cannot invalidate another still-valid copy. If fast offboarding or cross-app revocation is required, implement server-side revocation/state checks, introspection or a validated logout notification mechanism and verify the actual maximum latency. Do not assume role removal or pressing logout in Keycloak immediately invalidates every previously issued token.

### 6. Define sign-out and safe recovery

Use an explicit, CSRF-protected sign-out action, not a GET mutation. Agree on the difference between local app sign-out (clear/invalidate local session even if Keycloak is unavailable) and federated sign-out (also request termination of the provider SSO session, potentially affecting other applications). Local sign-out followed by sign-in may use the still-active SSO session; do not promise that it always asks for credentials again.

If federated logout is selected, use OIDC RP-initiated logout against the trusted discovered `end_session_endpoint` (not an arbitrary request-supplied URL or legacy direct refresh-token logout). Before invalidating the local session, retrieve only a valid, correctly bound ID-token hint if needed; clear local credentials first, then perform the provider handoff with the approved client identification and registered `post_logout_redirect_uri`. Use a bound one-time logout state when correlating a return; validate it before relying on the response. An ID-token hint may be passed to the trusted provider as specified by the protocol, not exposed in the application session or logs. If the hint is unavailable, handle the provider's confirmation behavior and do not pretend that federation succeeded. Use appropriate no-store/referrer policy and redacted proxy/access logs for all auth paths.

Land on a safe signed-out page or explicit login action, not an automatic login loop. No sensitive data or exception dumps. If the product requires provider-initiated logout across applications, separately select and implement front-/back-channel support with protocol-compliant signed logout-token validation (issuer, audience, event, session/subject, freshness and replay protection), mapped server-side invalidation and appropriate endpoint authorization; do not assume Auth.js supports that automatically.

Validate sign-in and sign-out return paths as approved same-origin destinations; reject foreign hosts, protocol-relative, encoded/ambiguous destinations and auth loops. Distinguish cancellation, invalid callback, wrong client/issuer, expired session, denied account, provider outage and misconfiguration in sanitized diagnostics. Avoid revealing tokens, raw claims, private IDs or personal data. On protected routes use no-store/private data handling; exclude auth endpoints/personalized content from service-worker caching and analytics. A noindex directive is not access control.

### 7. Verify before rollout

Run the canonical quality gate and native build without live credentials/network/DB access. Use deterministic DB-free tests for config, claims, redirects, expiry, refresh failure, and permitted/denied access. Use test-only mocked protocol responses or an explicitly isolated test provider without introducing any production test-login path. Any actual provider configuration, external requests or isolated DB/E2E target requires separate approval.

Suggested adoption acceptance criteria:

- [ ] Frozen installation, format, lint, typecheck, unit/component tests and native build pass. Missing/malformed config, wrong host and issuer discovery mismatch fail closed; DB-free smoke has no provider requests or privileged fallback.
- [ ] Desktop/mobile sign-in with expected callback, verified issuer/subject, correct local actor and minimal UI session; cancellation, failed exchange, expired/replayed code, wrong state/PKCE/nonce, invalid signature/algorithm, wrong issuer/audience, expired or missing required claims denied. Key rotation and unknown key behavior verified.
- [ ] Independent API/action/data access checks deny anonymous, ineligible, forged-role, wrong-client and other-resource access. Identity collisions, username/email changes and optional concurrent provisioning cannot switch or duplicate actors. Separate apps/environments do not accept one another's cookies or tokens.
- [ ] Session lifetime and refresh tests cover valid renewal, omitted/rotated refresh token, simultaneous requests across replicas, stale writes, wrong identity, timeout, provider outage, storage error and refresh rejection. Removed roles/offboarded accounts denied within the documented policy window. No renewed authorization beyond lifetime or on failed verification.
- [ ] Local logout and, if selected, federated logout succeed with registered destinations, valid hint/state, cancellation, provider failure and safe signed-out recovery. Test invalid/replayed logout callbacks and provider-driven logout if selected. Verify expected SSO behavior across approved clients without granting unintended access.
- [ ] Private output/session fields, secure cookies, redirects, proxy/TLS, logs, telemetry, caches and PWA behavior have no credential/claim leakage. Verify that optional Login First policy does not intercept callbacks or errors if selected.
- [ ] Verify the target-compatible artifact through existing release procedures and isolated resources; use desktop/mobile E2E and relevant Lighthouse checks. With separate approval, validate actual Keycloak discovery, client settings, scopes, callback, reauthentication, token renewal, logout and failure behavior on the agreed non-production origin. Mocked tests are not proof of live provider integration.

Record actual evidence and unexecuted checks in the issue/PR, not the instructional README or plan. A published plan is not an implemented or live-validated authentication feature.

## References

- [Auth.js Keycloak provider](https://authjs.dev/getting-started/providers/keycloak)
- [Auth.js installation](https://authjs.dev/getting-started/installation)
- [Auth.js session strategies](https://authjs.dev/concepts/session-strategies)
- [Auth.js refresh token rotation](https://authjs.dev/guides/refresh-token-rotation)
- [Auth.js deployment](https://authjs.dev/getting-started/deployment)
- [Keycloak server administration](https://www.keycloak.org/docs/latest/server_admin/)
- [Keycloak OIDC endpoints](https://www.keycloak.org/securing-apps/oidc-layers)
- [Keycloak hostname configuration](https://www.keycloak.org/server/hostname)
- [OpenID Connect Core](https://openid.net/specs/openid-connect-core-1_0.html)
- [OpenID Connect RP-Initiated Logout](https://openid.net/specs/openid-connect-rpinitiated-1_0.html)
- [OpenID Connect Back-Channel Logout](https://openid.net/specs/openid-connect-backchannel-1_0.html)
- [Next.js authentication and authorization](https://nextjs.org/docs/app/guides/authentication)
