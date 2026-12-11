# Role-Based Access Control (RBAC) Implementation Plan

## Purpose and applicability

This optional blueprint defines application authorization for products with distinct roles or permissions. Select it only when the project brief requires such distinctions; use the [Web Foundation](web-foundation.md) and the relevant authentication/session plan. [Login First](login-first.md) is an independent route-access policy, not a prerequisite for RBAC. Public functionality, authenticated user functionality and staff administration may coexist.

Authentication establishes the actor's verified identity. Authorization decides whether that actor may perform a particular action on a particular resource. RBAC maps roles to capabilities; ownership, tenant membership, resource state and other contextual conditions may further restrict those capabilities. Do not treat authentication, a role name or access to an admin shell as proof of permission to perform every operation.

## Prerequisites

- Approve actors, resource types, operations, tenant/workspace boundaries, public exceptions, default admission and the initial role/permission matrix. Identify high-impact operations and whether additional confirmation, recent authentication or separation of duties is required.
- Choose the authoritative source of assignments (local application records, externally mapped roles, or a deliberately separated combination), who may change them, and the maximum acceptable permission-revocation latency.
- Agree on identity mapping using stable verified identities, session invalidation behavior, account status rules, audit data and retention, and isolated synthetic actors/resources for tests. Do not assume provider enrollment grants application admission.
- Follow [Environment Configuration](../agents/environment.md), [Database](../agents/database.md), [Testing](../agents/testing.md) and [Build and Runtime](../agents/build.md). This plan does not authorize database/provider access, assignments to real users, infrastructure changes or deployment.

## Implementation sequence

### 1. Define a small, explicit permission model

Define the application operations that need protection before choosing role names. Give each permission a stable, language-neutral identifier (for example, `content:read`, `content:edit`, `content:publish`, `access:manage`). Distinguish read, create, update, delete, publish, export, moderation and access management when they represent different privileges. Do not grant a broad write permission merely to simplify the UI.

A hypothetical matrix for an editorial product (not universal roles or mandatory capabilities):

| Permission      | Reader | Editor | Publisher | Access manager                |
| --------------- | ------ | ------ | --------- | ----------------------------- |
| content:read    | Allow  | Allow  | Allow     | Deny                          |
| content:edit    | Deny   | Allow  | Deny      | Deny                          |
| content:publish | Deny   | Deny   | Allow     | Deny                          |
| access:manage   | Deny   | Deny   | Deny      | Allow, within delegated scope |

Every allow remains subject to the resource and actor-state checks. An access manager does not automatically gain content or unrestricted role-assignment rights. Assign more than one role only when the approved policy allows it. For a simple additive model, combine granted capabilities by set union; allow an operation only when all required capabilities are granted and admission, resource and scope checks pass. Suspended/disabled actors, explicit applicable restrictions and missing or unknown permissions deny access. If explicit deny rules or role hierarchy are necessary, define precedence, inheritance and cycle/conflict behavior explicitly rather than introducing them by default.

Use a single typed, reviewable server-side permission catalog and role mapping for a small fixed role set. New permissions and routes deny by default until mapped and reviewed. Prefer explicit checks by permission over scattered role-name comparisons, wildcard superuser checks or inferring privilege from labels. A public operation must be deliberately classified as public; an unclassified operation is not public.

### 2. Choose one authority for each assignment

| Assignment model                 | Source of truth and use                                                                                                                                                                                                                                    |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local application roles          | Trusted local user/access records and an approved role mapping; suitable when the application owns membership or product-specific roles.                                                                                                                   |
| External identity-provider roles | Verified, application/client-scoped role claims from the approved issuer, explicitly mapped to known application roles. Suitable for centralized staff management.                                                                                         |
| Mixed policy                     | Explicitly define which source owns each assignment and scope (for example, staff admission from a provider, tenant membership from the application); require applicable constraints together, never accept whichever source happens to grant more access. |

With [Google Authentication](auth-google.md), a successful Google login is identity, not an administrator role. With [Keycloak Authentication](auth-keycloak.md), prefer dedicated client roles for application-specific privileges if the owner selects that model. Validate issuer, intended token type, signature, audience/client binding and temporal claims using the chosen authentication library before reading claims. Map only the approved role namespace for the particular client; do not consume another application's roles, realm-management roles, arbitrary group names or email domain as implicit privilege. Missing, unexpected or malformed claims yield no grants. Do not expose access/refresh tokens to client components.

For local assignments, a simple fixed role or role set may suffice; add normalized role membership records with foreign keys and uniqueness only where multi-role, scope, or runtime administration requires them. Use constraints to prevent invalid associations and scope confusion. The permission catalog and assignment store must have distinct, explicit ownership. Runtime-configurable permission definitions, external policy engines and database row-level security are separate choices, not required for every product.

Do not maintain editable copies of the same role assignments in two systems. Local caches of externally owned claims are derived state with an explicit freshness/invalidation contract, not a competing authority. Unknown identities, disabled memberships and missing/wrong scope must not auto-provision privileged access. Keep bootstrap/initial privileged assignment an explicit authorized provisioning operation; never infer the first registrant is an administrator.

### 3. Centralize evaluation and enforce at protected operations

Separate a pure, deterministic permission evaluation function from server-only actor resolution, resource loading and enforcement. A minimal contract can be expressed as `can(actor, permission, resourceContext)` and `requirePermission(...)`; the latter must reject unless the trusted actor and all required conditions are valid. Treat this as illustrative naming, not a mandated public API.

Evaluate in this order: verify the session or other approved caller identity; validate admission/account status and effective assignments; resolve the intended resource and trusted scope; evaluate required permission and resource constraints; perform the operation only if allowed. Use server-derived identities and context, not client-supplied role/tenant/owner fields. If a policy or identity dependency is unavailable, fail closed.

| Enforcement boundary                | Responsibility                                                                                                                                                                          |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Page and RSC rendering              | Check before reading private data, streaming private content or generating sensitive metadata.                                                                                          |
| Route Handler and remote API        | Independently validate each method and operation; bound route classification and deny unclassified endpoints. Include exports, downloads, search and bulk operations.                   |
| Server Action and domain service    | Recheck caller, capability and resource on every invocation, including direct requests and calls through alternate routes. Validate input and retain applicable CSRF/origin safeguards. |
| Data access                         | Constrain queries and mutations to permitted owner/tenant/resource scope; return only authorized fields, aggregates and records.                                                        |
| Proxy, layout and client navigation | Optional early redirect/filter for UX and defense in depth; never the only enforcement point.                                                                                           |

For object-level access, possession of a UUID/slug, URL, row ID or elevated role is not proof of access to another user's or tenant's object. Resolve relationships and scope from authoritative data; filter lists, counts, search, nested resources and export results just as strictly as single-record endpoints. Perform authorization and state-sensitive writes using the appropriate transaction, scoped conditional update or locking strategy to prevent stale-check races. Check each member of a bulk operation; define atomic rejection or explicitly authorized partial semantics.

Return 401 for missing/invalid authentication on protected APIs, 403 for verified actors without permission, or 404 when an explicit concealment policy applies. Return safe unavailable failures when authorization cannot be evaluated. Use the selected [Login First](login-first.md) navigation and recovery policy where applicable; an authenticated forbidden actor must not loop into sign-in. No sensitive error details or resource existence leaks.

### 4. Manage assignments and active sessions

Do not build role-management UI if the chosen authority is operated externally and the application does not own those changes. For an approved local role-management feature:

- Require a distinct assignment-management permission, an explicit grantable role/scope set and server validation of both actor and target. Administrative access to a page is insufficient. Prevent self-escalation, cross-tenant grants, assignment outside delegated authority and unauthorized removal of critical access. Define last-administrator/recovery behavior where applicable.
- Treat assignments, revocations and account-state changes as protected mutations; validate the current actor's authority again at the write boundary. Audit actor, target, changed role/scope, time, outcome and correlation identifier with minimal necessary data; do not log tokens or secrets. Use an audited provisioning path for the first privileged actor rather than hard-coded credentials.
- Make the role catalog and changes reviewable. If future rights depend on dynamic policy or cached state, define how old policy versions are invalidated across all replicas. Use the existing database/migration foundation if persistence changes are approved.

Resolve current authority for protected requests according to the approved revocation budget. For local roles, read current membership/status or validate a session permission version against an authoritative current version. Invalidate associated cached authorization decisions after change, including across replicas, and enforce the documented freshness bound. For external roles, verified JWT claims are a snapshot until renewed or independently revalidated; refresh, short-lived tokens, server-side session invalidation or a trusted current-membership check may be needed. If immediate revocation is required, do not rely solely on a long-lived JWT or eventual refresh. Measure the actual bound and test provider outage and stale session behavior. Coordinate selected SSO/federated logout and back-channel invalidation through the provider plan; logout alone is not a substitute for revoking application permissions.

Privilege elevation requires freshly verified authority; do not trust a stale client session after a successful assignment. Denied writes cannot be automatically replayed after re-login. Account suspension, membership removal and deactivation must take precedence over role grants. Coordinate concurrent requests and role changes; sensitive operations must revalidate at the transaction boundary where the model requires it.

### 5. Reflect capabilities in the UI without making it a security boundary

Derive menus, buttons, dialogs and page entry from the same approved capability model. Send only the minimal effective capabilities needed by the current client, not all assignments, provider tokens, protected data or internal policy details. A disabled action should have an accessible reason where useful; hide unavailable functionality when disclosing it is inappropriate. Maintain keyboard, mobile and feedback conventions from the web foundation.

On a role or account change, refresh the affected UI state, close or disable stale privileged forms, and clear private data caches as applicable. Always handle a server denial after rendering a previously permitted control. Do not use browser storage, hidden controls, client redirects, role-name checks in React or a client-side policy copy as authorization. If [Internationalization](i18n.md) is selected, localize role labels and safe errors, never permission identifiers or role-mapping keys. Do not share private data across actors, tenants or permission versions through Next.js caching, CDN caches or the optional PWA.

### 6. Integrate with the existing delivery and testing model

Keep policy evaluation testable without a provider or database using synthetic role/permission matrices and trusted fixture actors. Test real persistence and atomic authorization checks only on explicitly approved isolated resources. Use the canonical root quality gate and existing unit/component/integration and release E2E workflows; do not add duplicate scripts without approval.

Build the application without provider calls, credentials or database actions. DB-free smoke verifies safe public/unauthenticated behavior without installing a default privileged actor or exposing a production-traversable authentication bypass. For an adopting implementation, verify the actual artifact with isolated test identities and data; real provider claim mapping/revocation is a separate approved integration check.

## Alternatives and constraints

- A product with only owners and no staff roles may need ordinary ownership authorization rather than a role-management system. A small staff product can use a fixed role-to-capability map without a database-managed permission editor.
- Tenant memberships, relationship-based rules, attribute-based conditions or a scoped resource authorization model can complement fixed roles. Avoid role explosion by representing resource relationships/attributes explicitly rather than inventing one role per object.
- A policy-engine service or database row-level security may provide additional protection if justified; do not replace the application enforcement boundary or introduce infrastructure merely to implement RBAC.
- Keep user-account lifecycle, admin shell, audit retention and provider operation separate scopes. No universal list of roles, automatic admin privilege, shared realm or mandatory Keycloak implementation is implied.

## Acceptance criteria for an adopting project

| Verification                            | Expected result                                                                                                                                                                                                                                                    |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Unit: role and permission matrix        | Each role grants exactly its approved capabilities; multiple roles combine as specified; unknown roles add no grants; unknown permissions, empty assignments, missing scope and conflicting restrictions deny by default.                                          |
| Unit: identity and assignment mapping   | Verified selected source maps only approved roles; wrong client/issuer, invalid or malformed claims, unverified identities, revoked admission and unexpected external roles give no privilege.                                                                     |
| Unit/integration: resource access       | Owner/tenant/resource/method constraints hold; direct and alternate entry points check the same permission; list/count/search/download/export/bulk cannot disclose or alter other actors' resources. Denied requests produce no writes.                            |
| Integration: role management and audit  | Only delegated managers may grant/revoke permitted roles within scope; self-escalation, out-of-scope changes, race conditions and unauthorized last-admin removal (if applicable) are rejected; audit records are correct and safe.                                |
| Component: UI capabilities              | Menus/actions reflect approved permissions and accessible denied states; stale UI responds safely to a server rejection; no private data is delivered for hidden controls.                                                                                         |
| E2E: positive and negative requests     | Authorized users complete approved operations; guest, unprivileged user, another owner/tenant and wrong-role actor cannot access or mutate protected resources via direct URLs, API, Server Actions, RSC, prefetch, forged client claims or modified resource IDs. |
| E2E/integration: active session changes | Grant/revoke/suspension, concurrent and stale requests, multiple replicas if applicable, provider/authority failure and selected logout behavior meet the approved invalidation bound; no unauthorized mutation or stale privilege.                                |
| Release verification                    | Existing quality gate and native build pass; actual artifact smoke is safe without secrets/DB, isolated E2E verifies adopted policy on desktop/mobile and applicable API/provider checks.                                                                          |

Record evidence and unexecuted checks in the adopting issue/PR. This blueprint documents the approach; it is not evidence of deployed role enforcement or production access changes.

## References

- [OWASP Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html)
- [OWASP Authorization Patterns](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Patterns_Cheat_Sheet.html)
- [Next.js Authentication and Authorization](https://nextjs.org/docs/app/guides/authentication)
- [Next.js Mutating Data](https://nextjs.org/docs/app/getting-started/mutating-data)
- [Next.js Route Handlers](https://nextjs.org/docs/app/getting-started/route-handlers)
- [Keycloak Server Administration Guide](https://www.keycloak.org/docs/latest/server_admin/) (for the selected Keycloak version, review client roles, role scope mappings and token claims)
