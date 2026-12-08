# Architecture and Module Boundaries

## Applicability and ownership

- Design for the approved project brief, actual runtime and deployment boundaries. Follow KISS, YAGNI and Single Source of Truth. Choose the minimum sufficient architecture; a static site, single application or modular monolith does not require extra services or packages solely to satisfy this canon.
- Identify the authoritative owner of each data model, writable resource, migration stream, business invariant and contract. Keep one logical writable authority per resource; this does not require all products to share a database, server or repository. Follow [Database Configuration and Operations](database.md) for database lifecycle and access.
- Enforce shared business rules in their owning trusted boundary and reuse that behavior across web, admin, API and background entry points. Do not independently implement the same invariant or migration history in each consumer. Client-side validation improves UX but does not replace authoritative validation and permission checks.
- Derive secondary representations, caches and read projections from their authority. Where duplication is necessary, define ownership, synchronization, freshness, failure and recovery semantics; do not introduce an independent writable copy with ambiguous authority.

## Dependencies and public interfaces

- Direct dependencies by responsibility: UI and transport delegate business operations to the owning use case or domain boundary, which coordinates persistence and external integrations as appropriate. Keep domain rules independent of presentation. Use dependency inversion where it provides a real isolation or substitution benefit, not as a mandatory generic repository or dependency injection layer.
- Pure shared contracts (DTOs, types and runtime validation where needed) MUST remain independent of application-private implementations, framework runtimes, database access and secrets. Reusable presentation modules MUST NOT depend on server-only persistence or privileged services.
- Declare actual inter-package dependencies and expose intentionally supported public interfaces (for example, package exports). Do not import another application's private source or bypass package boundaries through deep relative imports. Avoid cyclic dependencies between modules and packages; legitimate recursion within a pure implementation is not a dependency cycle between boundaries.
- Distinguish shared contracts from implementation details. Validate input at the trusted runtime boundary; compile-time types alone are insufficient. Expose only the minimal safe, serializable data needed by the consumer rather than raw private persistence records or configuration. Follow [Application Security](security.md) for actual trust, authorization and disclosure rules.
- Keep in-process calls direct when they meet the approved trust and runtime boundaries. Use explicit, versioned or compatibility-managed network contracts when independently deployed runtimes need to communicate. Do not add self-HTTP calls, an extra API tier or microservices without a demonstrated requirement.

## Server and client separation

- Identify which modules execute on the server, in the browser, at build time or in another runtime. Keep privileged operations, database clients, private configuration and secrets in their trusted server boundary; use framework-supported server-only markers or equivalent safeguards.
- Check transitive imports, re-exports and shared barrel modules, not just immediate imports. Browser code MUST NOT receive or execute server-only implementation. Erased type-only imports may be appropriate when they do not introduce runtime coupling or expose private contracts.
- Framework-supported remote actions (for example, Next.js Server Actions) are transport entry points, not permission to import server persistence into the browser. Apply authoritative validation and authorization independently of the caller, following [Application Security](security.md).
- Keep configuration and build/runtime access consistent with [Environment Configuration](environment.md) and [Build and Runtime](build.md). A module's directory name or rendering mode alone does not establish a security boundary.

## Modularity and shared administration

- Prefer feature-local code until a stable multi-consumer need or a demonstrated isolation boundary justifies extraction. Keep new shared modules cohesive, with an explicit owner, purpose, consumers and public interface. Do not create empty packages, speculative abstractions or a catch-all shared utilities layer.
- A shared admin application may manage multiple products through their approved contracts, with explicit product/resource ownership, identity and permission scope. Each product retains its own authoritative data and operations. Sharing administration does not require public applications to adopt the same framework, release cadence, deployment or repository topology; do not introduce an additional writable authority for convenience.
- The following is an illustrative layout for a sufficiently complex project, not a required directory structure, package list or dependency graph. Responsibilities may remain in one application or be distributed across independently deployed repositories. Only introduce a boundary when justified by the actual project.

| Example location     | Responsibility                                       |
| -------------------- | ---------------------------------------------------- |
| `apps/web`           | Public or user-facing presentation and transport     |
| `apps/admin`         | Administrative presentation and transport            |
| `packages/core`      | Shared domain rules and business operations          |
| `packages/contracts` | Consumer-facing types, DTOs and validation contracts |
| `packages/db`        | Owning persistence models, migrations and access     |
| `packages/ui`        | Reusable presentation components and helpers         |

## Decisions and verification

- Significant architectural changes require an approved Architecture Decision Record (ADR) before implementation, as defined in [GitHub Issue Management](github-issues.md). Record the current baseline, problem, considered alternatives, decision and rationale, ownership and dependency/interface changes, trade-offs, consequences, and applicable compatibility, migration and rollback strategy. Link the ADR to the issue; a project may organize ADRs under `docs/architecture/` when useful. Do not require an ADR for routine changes or create empty documentation structures.
- Distinguish the approved target architecture from verified existing implementation. Plan incremental changes that preserve approved behavior, external contracts and security boundaries. Do not restructure unrelated modules, move data ownership or change deployment topology under the authority of a routine feature or documentation task.
- For changed boundaries, review public interfaces, declared dependencies, transitive imports, runtime separation and ownership. Use appropriate import/contract checks and representative behavior tests, including negative boundary and bypass scenarios when relevant. Reuse [Testing](testing.md) and [Build and Runtime](build.md); do not impose a new scanner, script or CI workflow solely to satisfy this rule.
- Record actual evidence, decision links, risks and applicable verification results in the issue/PR. A directory tree, package manifest or approved ADR alone does not prove implementation conformance.

## References

Use these sources as engineering guidance, not a mandatory framework or repository layout.

- [Next.js Data Security](https://nextjs.org/docs/app/guides/data-security)
- [Next.js Server and Client Components](https://nextjs.org/docs/app/getting-started/server-and-client-components)
- [Node.js Packages](https://nodejs.org/api/packages.html)
- [Turborepo repository structure](https://turborepo.dev/docs/crafting-your-repository/structuring-a-repository)
- [Microsoft common web application architectures](https://learn.microsoft.com/en-us/dotnet/architecture/modern-web-apps-azure/common-web-application-architectures)
- [Microsoft architecture decision records](https://learn.microsoft.com/en-us/azure/well-architected/architect-role/architecture-decision-record)
