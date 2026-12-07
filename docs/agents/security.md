# Application Security

## Applicability and trust boundaries

- Apply these rules to every project, proportionately to its actual features, data sensitivity and threat model. Optional implementation plans may specify mechanisms but MUST NOT weaken this baseline. A public static site does not require an identity provider, RBAC, a database or a separate backend solely to satisfy it.
- Before introducing or changing a security-sensitive surface, identify its trusted authorities, actors, data, entry points, external destinations and abuse scenarios. Explicitly classify public, protected and internal operations and resources. Unknown permissions and unclassified protected operations MUST deny access.
- Use least privilege for users, staff, services, jobs, database roles and external integrations. Avoid shared privileged credentials or blanket administrative access. Verify the actual trust boundary; access through a proxy, private network or internal route does not itself establish authorization.
- Do not weaken security to make a demonstration, smoke test, integration or deployment work. No hardcoded privileged actor, production-traversable test bypass or silent fallback from missing required security configuration.

## Authentication and authorization

- Where an operation requires identity, authenticate against the approved authority using maintained, supported mechanisms. Validate relevant credential/token properties (including issuer, audience, signature and expiry where applicable); derive actor identity, roles and scope on the trusted server. Never accept a client-supplied owner, user ID, role, permission, arbitrary header or mere token presence as authority.
- Enforce current operation, resource, ownership, tenant and field-level permissions as applicable BEFORE reading, modifying or delivering protected data. Check all relevant entry points independently, including direct requests, alternate methods, nested/batch resources, files, internal calls, server actions, background jobs and long-lived connections. Centralize shared policy in the owning server boundary; UI visibility, layouts, middleware, guessed-ID resistance and SEO directives are not authorization.
- Specify admission, session expiry and revocation semantics; enforce changes within the approved freshness budget. Do not authorize dynamic restrictions from stale client state or an old token alone. Recheck or invalidate affected active sessions, caches, queued work and connections as applicable. Fail closed when required identity, authorization or security-critical dependencies cannot be verified.
- Protect credential and session exchange with authenticated encrypted transport across untrusted networks; use HTTPS for deployed browser applications. Apply appropriate secure cookie attributes, bounded session lifetimes, safe redirect validation and additional verification for sensitive operations where applicable. Use approved, maintained cryptographic primitives and key management; do not invent cryptography or assume encryption substitutes for access control.

## Input, output and abuse protection

- Treat external input, including headers, query parameters, service responses, files and stored user/staff content, as untrusted. Validate on the authoritative server boundary (not only client types/forms): parse expected formats, allowlist fields/types, enforce size/range/semantic limits and domain invariants. Prevent mass assignment and unsafe implicit coercion. Use parameterized database queries, safe command APIs and context-appropriate output encoding; sanitize allowed rich markup with a maintained mechanism. Do not interpolate untrusted data into executable markup, queries or commands.
- For selected file, path, URL, redirect or outbound-fetch features, constrain destinations and access to approved scope; validate actual content and path resolution, prevent traversal, unsafe rendering and server-side request forgery (including redirected destinations). Avoid arbitrary filesystem or network access derived from caller input.
- Do not use GET/HEAD for requested business mutations. Protect cookie-authenticated state changes against CSRF using the framework's effective protections or an equivalent verified design. Restrict cross-origin access to approved origins, methods and credentials where applicable; CORS is not authentication. Validate trusted external origins and forwarded metadata at the actual proxy boundary.
- Establish applicable browser security policy (for example CSP, framing protection and safe content-type handling) according to the actual stack and approved external integrations. Verify effective responses; do not blindly loosen a policy to remove errors. Exact headers and proxy implementation belong to product/deployment configuration.
- Bound abuse-sensitive operations and resource consumption as warranted by risk: request sizes, pagination, uploads, concurrency, retry budgets, timeouts and rate limits. Use safe failure and recovery, protect integrity against replay and concurrent conflicting operations; limits MUST NOT replace authorization.

## Secrets and private data

- Follow [Environment Configuration](environment.md), [Database](database.md) and [Build and Runtime](build.md) for secret storage, explicit credentials/targets, build isolation and release artifacts. Never expose secrets through source control, client bundles, logs, errors, URLs, test outputs or diagnostics. If a secret is exposed, stop the affected operation, restrict disclosure, report the exposure without copying the value and arrange approved revocation/rotation; deleting the value from a file is not remediation by itself.
- Collect, retain and disclose only data needed for the approved purpose. Apply appropriate scoped access, protection in transit and at rest according to sensitivity, and reviewed retention/deletion/restore rules. Do not invent a universal retention period, legal conclusion, data processor or additional identity tracking.
- Use explicit safe response projections; avoid serializing entire private records or exposing other users' data, internal authority details, credentials or raw exceptions. Keep private files outside public storage roots. Prevent protected content from leaking through public/static output, metadata, shared/proxy/browser caches, offline storage, logs, traces, analytics, exports, screenshots or source maps. Clear or invalidate account-specific application state when access changes.
- External collection, reporting, publication or transfer of private data requires the approved recipient, purpose and access/retention policy. Treat telemetry and diagnostic providers as external data destinations; verify actual serialized outputs and redact at the source. Consent for one purpose does not authorize unrelated collection.
- Follow [Content Import](content-import.md), [Seeds](seeds.md) and [Testing](testing.md): real content and private data do not belong in Git, ordinary tests or demonstration fixtures. Use synthetic data by default. Access to real resources, backups or diagnostics requires the existing separate authorization and safe handling controls.

## Dependency and release security

- Use trusted dependency sources and supported runtime/tooling versions, keep the package-manager lockfile and reproducible installation, and review necessity, provenance, compatibility and direct/transitive/build-time risk when adding or updating dependencies. Follow [Formatting](formatting.md), [Linting](linting.md) and [Build and Runtime](build.md). Do not bypass integrity checks, manually patch installed dependencies as a delivered fix or run blind forced upgrades.
- Review applicable security advisories against the resolved dependency tree when changing dependencies and before release, including production and relevant build/development dependencies. Use approved ecosystem advisory tools or an equivalent documented review; assess affected versions, actual exposure, exploitability and mitigations. Keep any network-dependent scan separate from the existing offline/DB-free daily quality gate; do not introduce a mandatory provider, CI workflow or permanent package script without approval.
- Unassessed relevant High/Critical findings block the release decision. A confirmed, unmitigated critical risk is a NO-GO. Resolve or effectively mitigate applicable findings; demonstrate non-applicability when justified. Document other residual risks with evidence, owner decision, mitigations, review/expiry and follow-up. Do not suppress or reclassify findings merely to pass a scan; a clean advisory report alone is not proof of security.
- Follow the existing release and approval boundaries. Verify the actual release revision and selected configuration when relevant; do not infer deployed behavior from a local build, dependency upgrade or merged PR. Do not start deployment, access real resources or change infrastructure/provider permissions under the authority of this rule.

## Verification

- Plan positive and relevant negative tests for every introduced or changed security boundary, not only issues classified as Security. Cover direct bypass, anonymous/missing/invalid/expired/revoked identity, forged actor/role/owner, wrong resource/tenant/field, malformed or oversized input, injection/unsafe output, invalid origin and unavailable authorization as applicable. Check unauthorized operations have no unintended read, write, external delivery or data exposure; also verify valid use and applicable race/replay/recovery behavior.
- Test actual owning services and representative entry points. Verify production-like artifact/session/cache/transport behavior where the protection depends on it; mocks, UI-only assertions, lint or successful builds alone do not prove enforcement. Include private-data non-disclosure in responses, logs, cache and external payloads when affected.
- Reuse existing quality/build gates and suite boundaries in [Testing](testing.md) and [Build and Runtime](build.md). Keep ordinary checks synthetic and DB-free; separately authorize real service/provider, isolated integration, release and production checks. Never bypass protection or weaken assertions to obtain a passing result.
- Record exact tested revision, relevant security checks, actual PASS/FAIL/NOT RUN/BLOCKED results, unresolved risks and owner decisions in issue/PR. Do not claim compliance with an external security standard from application of these rules.

## References

Use these sources as engineering guidance, not a universal certification or mandatory implementation stack.

- [OWASP Application Security Verification Standard (ASVS)](https://asvs.owasp.org/)
- [OWASP Top 10:2025](https://top10.owasp.org/2025/)
- [OWASP Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html)
- [OWASP Input Validation Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Input_Validation_Cheat_Sheet.html)
- [OWASP Secrets Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html)
- [OWASP Vulnerable Dependency Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Vulnerable_Dependency_Management_Cheat_Sheet.html)
- [NIST Secure Software Development Framework](https://csrc.nist.gov/projects/ssdf)
