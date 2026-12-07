# API and OpenAPI Foundation Implementation Plan

## Purpose and applicability

This optional blueprint covers stable application interfaces for browser clients, independently running applications, integrations and other approved HTTP consumers. Add a network boundary only when the actual consumer needs one. A single Next.js application can use direct server services and Server Actions without inventing a REST endpoint for every domain operation. OpenAPI is a machine-readable HTTP contract; Swagger UI is a separate, optional developer tool.

Extend [Admin Panel](admin-panel.md), [RBAC](rbac.md), [Login First](login-first.md) and the selected authentication plan. Preserve the independent health/version and application metrics contracts; do not treat private probes, internal dispatchers or database access as public product APIs.

## Prerequisites

- Inventory actual consumers, trust boundaries, independently deployed components, existing contracts, required operations, data sensitivity, authorization model, expected traffic and compatibility needs. Identify public, authenticated, partner and internal-only surfaces; do not expose a surface merely because it can be documented.
- Agree on contract ownership, versioning/deprecation, stable error semantics, payload and query limits, cache and retry policy. Identify any provider callbacks, asynchronous workflows, binary transfers or streaming requirements separately.
- Follow [Environment Configuration](../agents/environment.md), [Database](../agents/database.md), [Testing](../agents/testing.md) and [Build and Runtime](../agents/build.md). This plan does not authorize creating endpoints, changing schemas, opening network access, deploying a new service or accessing real data.

## Implementation sequence

### 1. Choose the correct application boundary

| Approach                    | Use when                                                                                                                                 | Boundary                                                                                                                                                        |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Direct server service / DAL | Server rendering or operations within one trusted server process                                                                         | Call the owning server-only service directly; no self-HTTP round trip or client import of persistence code.                                                     |
| Server Action               | UI-specific mutation in the same Next.js app                                                                                             | Treat it as an externally invocable server entry point; validate input and reauthorize every invocation. Do not expose it as a stable third-party API contract. |
| Next.js Route Handler / BFF | Browser fetch, download, callback, independently deployed consumer or explicit HTTP contract                                             | Thin transport adapter calling the owning service, validating request/response and enforcing the relevant access policy.                                        |
| Dedicated API runtime       | Existing separate backend, independently scaled or independently operated service, specialized runtime or external contract justifies it | Define an explicit network/security/release contract; do not introduce an extra backend for a simple monolith.                                                  |

Use the existing architecture. HAIOK #237 provides a useful pattern: web/admin own UI, route and auth adapters; shared server-only domain services own business rules and resource-scoped authorization; persistence and migrations belong to the database layer; shared DTO/schema contracts contain serializable types and validation without secrets or server-only dependencies. The package names and granularity are illustrative; create shared packages only for genuine reuse. No mandatory universal API package or additional app.

A server component should normally call its own server service directly. An independently deployed consumer cannot assume access to another process's internal service or database. Establish the actual owning application/service and approved network contract, keeping data ownership and authorization unambiguous. Do not duplicate business invariants across Route Handlers, Server Actions, workers and admin adapters. The caller supplies a trusted server-derived actor/context, never a client-asserted role or owner.

### 2. Establish the HTTP contract

Use predictable resource URLs and conventional HTTP semantics. Choose operation-specific commands where a resource update alone would obscure business meaning. Do not use GET or HEAD to initiate business mutations (including implicit writes on reads); use authorized mutation requests. Avoid credentials or sensitive identifiers in URLs. Use stable resource IDs rather than exposing internal database layout.

| Method     | Typical semantics                                                                                                                                                 |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET / HEAD | Safe retrieval / metadata; no requested mutation.                                                                                                                 |
| POST       | Create a resource, submit a command or start asynchronous processing.                                                                                             |
| PUT        | Replace the defined representation at the target; repeated equivalent requests have the same intended effect.                                                     |
| PATCH      | Apply a documented partial update or patch format; not inherently idempotent.                                                                                     |
| DELETE     | Remove or transition the resource according to documented domain semantics; repeated requests have the same intended effect, not necessarily identical responses. |

Document request content types, versioned DTO shapes, required/optional/nullable fields, date/time and numeric representations, exact response body/headers and side effects. Return 200 for successful representations, 201 for creation (Location where appropriate), 202 for accepted but incomplete asynchronous work and a status mechanism where needed, 204 for success without a body. Define conditional request/cache behavior where applicable, including 304 and preconditions.

Use consistent meaningful failure codes:

| Status    | Contract                                                                                                                                          |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400 / 422 | Malformed request or semantic validation failure, according to the approved distinction.                                                          |
| 401       | Missing/invalid authentication; include the applicable authentication challenge for HTTP authentication. No HTML login redirect in a machine API. |
| 403 / 404 | Authenticated actor lacks permission, or resource is not found/its existence must be concealed according to policy.                               |
| 405 / 415 | Unsupported method (with Allow) or media type.                                                                                                    |
| 409 / 412 | Domain/state conflict or failed explicit precondition.                                                                                            |
| 413 / 429 | Payload/rate limit; use Retry-After where appropriate.                                                                                            |
| 500 / 503 | Unexpected server failure or temporary unavailability; safe response without raw diagnostics.                                                     |

Choose one stable machine-readable error format for the relevant consumers, for example RFC 9457 Problem Details (application/problem+json) with a stable problem type or approved error code, safe title/detail, optional allowlisted field errors and opaque correlation ID. Do not make consumers parse localized messages or exception text. Preserve existing approved response contracts when migrating; avoid redesign merely to rename a field. Never return raw SQL, stack traces, credentials, validation echoes containing sensitive data, internal paths or unrelated resource existence. Log safely through [Application Observability](observability.md), not in client-visible details.

### 3. Validate and authorize at every entry point

Use a single authoritative runtime DTO validation contract for each input/output boundary. In TypeScript projects a supported schema library such as Zod (used in HAIOK) is a practical choice; TypeScript types alone do not validate network data. Reuse compatible schemas for inference and documentation where practical.

- Parse path, query, headers and body with correct coercion and type checks; reject malformed encoding, duplicate or unknown parameters according to a documented policy. Bound string/array/object sizes, nesting, bytes and processing before expensive operations. Distinguish omitted fields from explicit null, especially for partial updates. Validate supported content types and reject unintended multi-part/file inputs; follow [Media Storage](media-storage.md) for selected upload contracts.
- Use explicit input and response allowlists; map DTOs to domain commands and approved projections. Never pass arbitrary input to ORM update/where clauses or serialize entire database records. Validate domain constraints independently of shape and maintain database constraints/concurrency protection. Never accept caller-provided owner, role, tenant or privileged status as authority.
- Apply authentication consistently to every protected transport, including direct Server Action invocation, alternate methods/paths, nested resources, batch items and downloads. Validate token signature, issuer, intended audience, expiry and relevant claims under the selected provider contract. Use resource-scoped current authorization for reads/writes; proxy/middleware and UI visibility are only outer gates. Use deny-by-default policy for unknown routes and actions. Check object-, function- and field-level access and tenancy, not only broad role membership.
- For cookie/session-backed mutations enforce the selected CSRF/origin policy and appropriate cookie attributes; CORS is not authentication or authorization. Restrict cross-origin methods, headers, origins and credentials to approved consumers; do not combine wildcard origins with credentials. Apply same-origin policy by default where possible. For webhooks verify provider signature, timestamp and replay policy over the required raw bytes, then validate semantics and idempotency.
- Apply bounded abuse/rate/timeout limits per appropriate scope, with safe failure and backpressure. Protect outbound fetch destinations against SSRF and unauthorized redirects; do not expose arbitrary proxy or query execution. Use HTTPS on real network boundaries and private/internal access for service-only surfaces. Do not hardcode credentials or expose privileged service tokens in browser bundles.

Keep private responses and errors non-cacheable where required; explicitly control shared proxy/CDN caches and PWA/service worker behavior to avoid data crossing identity boundaries. Cache public representations only under the approved visibility, variation and invalidation contract. Use [PWA Foundation](pwa-foundation.md) where selected.

### 4. Design pagination, consistency and retry

For collections define bounded default and maximum page sizes, supported filters, deterministic sort with unique tie-breaker and explicit response metadata. Offset pagination can be enough for modest datasets; cursor/keyset pagination is appropriate for large or changing ordered datasets. Validate opaque cursor format and scope to the current filter/order, identity and tenant as needed; never trust a cursor as authorization. Define whether concurrent changes can cause duplicates/gaps or whether a snapshot is required. Count only visible data; total counts are optional and must not leak private resource existence. Bound expensive filtering and sorting.

Use transactions for business invariants, with resource/version predicates, unique constraints and concurrency controls. Where lost updates matter, define optimistic concurrency (such as ETag/If-Match or an explicit version token); reject stale writes rather than silently overwriting. Do not use check-then-write without a suitable concurrency guarantee.

HTTP method semantics do not themselves make implementation retries safe. For non-idempotent creation or commands that require retry protection, use a scoped idempotency key per logical operation, validated and persisted with a request fingerprint and outcome. Commit the business effect and idempotency record atomically where they share a database. Repeated equivalent requests return the documented result; mismatched payload/scope or in-flight conflicts receive a defined response. Bound key length, retention and concurrent reservation; reauthorize every request before revealing an outcome. Never return another actor's response by key alone. For external effects or 202 processing, use the durable intent, lease and ambiguous-outcome guidance in [Background Jobs](background-jobs.md). Do not automatically retry unsafe operations merely on timeout.

### 5. Describe the relevant HTTP surface in OpenAPI

**Recommended for stable cross-application, partner or external HTTP contracts:** OpenAPI with a compatible version and generation/validation toolchain. Prefer schema-derived/code-first documentation when the runtime schemas and routes are authoritative; design-first is suitable for independently coordinated consumer contracts. Keep one authoritative contract and detect drift between implementation, spec and generated clients. Swagger UI is recommended as a useful interactive developer tool where justified, not a required production feature or dependency.

Select a supported OpenAPI version (3.1 is an established example in ChildBex; newer compatible versions may be selected deliberately). Check actual generator, JSON Schema dialect, validation, Swagger UI and consumer support; do not upgrade the spec version just because a newer version exists.

Document stable operation IDs, paths/methods, parameters, content types, request/response schema and examples, status/error codes, security schemes/requirements, version and approved server origins. Include nullable/optional semantics, pagination, idempotency, conditional headers and rate/retry behavior where relevant. Use synthetic examples, never real patients, credentials, tokens, private URLs or production payloads. Explicitly distinguish public operations from authenticated ones; do not publish internal/admin/probe routes in a public specification. Use separate documents or controlled filtered projections where audiences differ.

If runtime security middleware is registered from OpenAPI metadata (as in ChildBex), preserve the actual security contract: verify every protected HTTP method and effective path, including parameterized path conversion, route precedence, implicit HEAD/OPTIONS and alternate entry points. Check the spec's AND/OR meanings for alternative security requirements, inheritance/overrides and explicit anonymous operations; reject missing or ambiguous security policy at startup/validation rather than silently expose routes. The metadata is not an object-level authorization engine; verify the owning domain service independently. Detect unregistered routes and spec operations lacking a corresponding handler.

Generate or maintain the document reproducibly from the approved revision, validate the chosen spec version and resolve refs offline using approved local inputs. Check unique operation IDs and route parity. Avoid fetching arbitrary remote refs during generation, validation or UI rendering. Treat generated artifacts as either reproducibly derived from source or reviewed versioned contract artifacts; document the chosen source of truth and compatibility check.

### 6. Provide safe developer documentation and compatibility

Swagger UI / equivalent API explorer is optional even when an OpenAPI document exists. Prefer a local or protected developer-only surface by default, including the raw JSON/YAML, UI resources and OAuth callback. Public documentation requires explicit product approval and a separate public-safe contract. Robots/noindex and hidden URLs do not implement access control.

- Pin compatible locally hosted UI assets and dependencies with the existing lockfile; avoid unversioned CDN scripts/styles, external validators and arbitrary spec URLs/config overrides. Do not modify node_modules manually as a delivered fix. Verify actual asset versions and rendering against the target build.
- If interactive calls are allowed, restrict destinations to approved isolated targets; disable or limit Try it out for unauthorized environments/operations. Keep auth independent of documentation access. Use approved OAuth/OIDC or bearer authentication with appropriate issuer/discovery normalization, redirect URLs and scopes; no client secrets, stored live tokens or credentials in the spec, client bundle, URLs, logs or screenshots. Do not persist authorization in shared browser sessions. Verify actual API authorization even if UI controls are hidden.
- Represent API compatibility separately from app release identity and OpenAPI specification version. If independent consumers need breaking-change management, agree on a version strategy (path, media type or other defined contract), additive-change policy, deprecation window, migration communication and removal criteria. Test existing consumers against changes; required fields, enum changes, error/status or semantic changes may break callers even if schemas appear compatible. Keep same-app private interfaces simple; no mandatory /v1 prefix or version per deployment.
- For adoption/migration inventory current routes and contracts, preserve behavior with small reviewable changes and compatibility adapters where justified. Do not impose a universal API refactor on existing products.

ChildBex #78 illustrates two separate obligations: maintain valid OpenAPI and working authorization registration, while verifying actual Swagger UI asset rendering and issuer normalization. The reported UI error is not proof of a particular root cause; test the document, browser and security independently. HAIOK #237 illustrates keeping Next.js as the owning HTTP boundary without an unnecessary intermediate API app.

## Alternatives and constraints

- No HTTP layer is needed for direct same-process server calls. Internal DTOs and runtime validation can be sufficient without OpenAPI. Stable external HTTP surfaces benefit from a machine-readable contract even when no interactive UI is shipped.
- An existing compatible API framework, typed router or validated manually maintained OpenAPI document is acceptable. Do not prescribe FeTS, Express, Zod, a code generator, API gateway or another runtime for every project.
- WebSocket/SSE, GraphQL, RPC and event contracts may need their own protocol, resynchronization, authorization and schema decisions. Do not add them by convention or assume an HTTP OpenAPI document fully describes their behavior.
- Do not implement any demonstration API, install packages, expose Swagger publicly, change server configuration or weaken existing mandatory rules as part of this planning document.

## Acceptance criteria for an adopting project

Apply the relevant scenarios and document why any are not applicable.

| Verification                     | Expected result                                                                                                                                                                                                                                      |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit: contracts                  | Valid and invalid path/query/body/DTO cases, malformed/oversized requests, unknown fields, null/omission and error mapping match the approved contract; no raw internal data.                                                                        |
| Integration: access boundaries   | Anonymous/invalid token, wrong role/tenant/owner, forged IDs/claims, direct action/route, alternate method/parameterized path, nested/batch resource, CSRF/origin and field-level bypass fail closed; valid access works.                            |
| Integration: HTTP semantics      | Correct content types, status/challenge/Allow/Location where applicable; no business writes via safe methods; private data cannot leak via cache, errors or pagination; limits enforced.                                                             |
| Integration: consistency         | Concurrent mutations, stale versions, duplicate/replayed idempotency keys, mismatched payloads and lost response produce the specified outcome without unintended duplicate effects.                                                                 |
| Contract: OpenAPI if selected    | Version/schema validation, local ref resolution, route/method/security parity, unique IDs, synthetic examples, request/response compatibility and breaking-change checks pass. Any metadata-driven authorization is exercised against actual routes. |
| E2E: developer tools if selected | Authorized isolated access to spec/UI renders pinned assets and expected schemas; approved synthetic GET/mutation works, missing/invalid auth and forbidden actor denied; no unapproved CDN, live endpoints, tokens or real data.                    |
| Release verification             | Existing project-wide gate and native build pass; applicable integration/release tests use separately approved isolated targets. Document actual consumers, ownership and operational access policies.                                               |

Record exact revision, commands and outcomes in the adopting issue/PR. A valid OpenAPI document or working Swagger UI alone is not evidence that an API is secure or deployed.

## References

- [Next.js Backend for Frontend](https://nextjs.org/docs/app/guides/backend-for-frontend) and [Data Security](https://nextjs.org/docs/app/guides/data-security)
- [HTTP Semantics (RFC 9110)](https://www.rfc-editor.org/rfc/rfc9110.html) and [Problem Details (RFC 9457)](https://www.rfc-editor.org/rfc/rfc9457.html)
- [OpenAPI Specification](https://spec.openapis.org/oas/latest.html)
- [Swagger UI configuration](https://swagger.io/docs/open-source-tools/swagger-ui/usage/configuration/)
- [OWASP REST Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html)
