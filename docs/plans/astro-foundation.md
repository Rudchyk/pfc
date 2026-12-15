# Astro Foundation Implementation Plan

## Purpose and applicability

Use this optional blueprint for public content-oriented sites such as company sites, portfolios, blogs and landing pages. Select Astro only when the brief justifies it. Prefer static HTML/CSS for content that can be published at build time; add interactive islands or server rendering only as needed. Follow [Architecture](../agents/architecture.md), [Application Security](../agents/security.md), [Technical SEO](../agents/seo.md) and the applicable portions of [Web Foundation](web-foundation.md). A public frontend does not require a shared admin, database, Node.js production process or PWA solely because it uses Astro.

## Prerequisites

- Agree on public routes, languages, brand identity, content authority, editorial workflow, update frequency/freshness requirement, access boundaries, approved public origin and indexability.
- Choose the minimum rendering and delivery model based on required behavior and operational costs: static build, selected dynamic routes/islands, or on-demand rendering. Inventory dependencies, compatible runtime, provider limits, cache behavior and deployment ownership before adopting an adapter or service.
- Use the pinned supported Node/package manager, lockfile, source revision and project-local checks. Define the target artifact and explicit publication/rollback procedure before deployment. Do not copy another product's domains, credentials, bindings or data.

## Implementation sequence

### 1. Establish the independent static frontend

- Use native Astro file routes, shared layouts with a slot for page content, header/navigation/footer components and a common stylesheet. Keep shell/identity consistent across ordinary pages and the missing-route page. Use semantic landmarks, descriptive headings, accessible navigation with active-page state and keyboard focus, responsive layout and a skip link. Ordinary content navigation should work without client-side JavaScript.
- Keep common metadata and identity in a layout, with page-specific title and description. Provide valid favicon and Apple touch icon; add PWA features only if selected. Prefer system fonts/local optimized images and no third-party requests by default. Hydrate only actual interactive features; do not require React, MUI or Tailwind for a static site.
- Integrate Astro in the existing workspace/tooling if appropriate; use a scoped Astro parser/formatter and lint rules, Astro language tooling and `astro check`. Keep generated `.astro/` and `dist/` out of Git; use the canonical root check and ordinary build command. Reuse native CLI/workspace filters for individual operations instead of redundant root scripts.

### 2. Select rendering and runtime

| Model                          | Use when                                                                   | Delivery and constraints                                                                                                                                                                                    |
| ------------------------------ | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Static generation              | Public content may refresh on publication/build.                           | Generate HTML and assets; host the complete static directory. No per-request application process or database required.                                                                                      |
| Static with client islands/API | A small subset needs interactive behavior or approved dynamic public data. | Keep static shell; load only necessary client code and use a safe, explicit API contract. Browser requests must not contain admin credentials or bypass authorization.                                      |
| On-demand rendering            | Request-time data, authenticated views or freshness actually require it.   | Select a compatible adapter and runtime, define env/secret bindings, health, timeouts, caching, authorization and deployment/rollback. A Node adapter and an edge adapter are different deployment targets. |

Avoid adding a runtime/database because a static site's content is edited by an admin. Do not claim SSR compatibility from a static build. Determine whether a form needs an independently authorized backend; a client form alone does not establish secure submission or spam protection.

### 3. Design the CMS/admin publication boundary

- Follow [CMS Foundation](cms.md), [Admin Panel](admin-panel.md), [API Foundation](api-foundation.md) and the architecture canon. Keep each product's authoritative content/model and administrative permissions with its owning service; a common admin can manage multiple products through explicit scoped contracts without shared writable copies or an identical repository topology.
- Define draft, preview, publish and unpublish as distinct operations. A static frontend may consume a validated, immutable public projection at build time; trigger the approved publication build only on an accepted content revision. Build input includes the exact content revision as well as code revision. Do not store real content, secrets, private drafts or raw admin exports in Git, public output or frontend bundles. Protect preview with real access control.
- Verify a complete projection before publishing; build or fetch failure must not overwrite the last accepted artifact. Define cache freshness, revalidation/invalidation on publish and unpublish, rollback to a compatible content/code revision, and urgent removal when needed. Preserve coherent HTML/asset versions; retain previous verified assets as required by the selected provider's deployment behavior.
- For request-time API reads, use bounded timeouts, safe failure/revalidation and the least privilege required. No direct browser database connections or privileged admin tokens. Choose a database (including provider-specific options) only when required by the product.

### 4. SEO, identity, performance and analytics

- Follow the [SEO Foundation](seo-foundation.md) for semantic HTML, page metadata, canonical URLs, sitemap, robots, truthful JSON-LD, share images and hreflang when applicable. Generate only actual public canonical URLs from the approved origin and published routes. Private/preview/demo pages stay non-indexable and excluded from sitemap; noindex does not replace authorization.
- Static HTML cannot dynamically read a server env variable after build. Decide the approved public origin/indexing policy before generating indexable metadata; build-time public configuration is not secret. To promote the identical public static artifact through staging, enforce staging isolation and non-indexability at the host (for example, restricted access and a noindex HTTP header); if different embedded HTML is required, build and verify distinct identities explicitly. Never infer public indexability from production build mode.
- Keep actual missing routes 404, not a SPA fallback with HTTP 200. Verify trailing slash/redirect behavior and cache headers at the chosen host. Use accessible responsive navigation and meaningful alternatives, intentional device tests and approved performance budgets. Verify current artifact content, not only development output.
- Follow the optional [Analytics & Consent](analytics-consent.md) plan when approved; no tracking before the applicable consent decision, no real measurement ID or remote SDK solely for a demo.

### 5. Static delivery and Cloudflare option

- Build once from the approved revision; verify and publish the unchanged static output directory with its identity/checksum and content snapshot when applicable. Verify actual hosting revision, URL/status, TLS, metadata, static asset integrity, caching, isolation and rollback. Follow [Build and Runtime](../agents/build.md); do not apply a Node standalone tar or systemd lifecycle to a static directory merely because another workspace uses it.
- For a new Cloudflare-hosted static product, evaluate Workers Static Assets (assets-only, no Worker entrypoint or Astro adapter needed), existing Pages projects, or another approved static host. Compare actual request/asset limits, build and storage constraints, operational costs and migration/rollback. Do not assume the current cost or quota of a real account.
- With a pinned Wrangler CLI in an adopting project, a static Workers configuration can contain the following illustrative fields (resolve all identifiers and settings from the approved account; not a deployed PFC configuration):

```json
{
  "name": "<approved-project-name>",
  "compatibility_date": "<approved-YYYY-MM-DD>",
  "assets": {
    "directory": "./dist",
    "html_handling": "force-trailing-slash",
    "not_found_handling": "404-page"
  }
}
```

Verify the selected version's routing and actual provider preview before publication. Static assets must serve appropriate 404 status and the expected custom page, not a single-page-app catch-all. For Pages configure the corresponding output directory, missing routes and headers according to its current contract. No DNS/account/setup/deploy command without the owner authorizing the target.

- For on-demand Cloudflare rendering, evaluate the official Astro adapter, supported Workers APIs/bindings and exact compatibility date. Do not assume Node filesystem or process semantics, and keep runtime secrets out of static assets. A deployed adapter is a separate implementation and test contract; do not add it to a fully static site.

## Reference implementation in PFC

The independent `apps/astro` workspace uses Astro static output, native components/CSS and synthetic Ukrainian content. `src/pages/` supplies home, about and 404 routes; `src/layouts/BaseLayout.astro` owns the document shell/metadata; `src/components/` holds the header/footer, and `public/` contains the demo identity and robots file. The layout intentionally emits noindex on every page, with no canonical, sitemap, schema or analytics because none of its demo content is approved for public indexing. No database, external API, adapter, shared runtime or admin is installed for this app.

The Ukrainian README documents local dev/build/preview and the Playwright command. The static output is `apps/astro/dist/`, independently of `apps/web`. The owner selected Shared Nginx static serving for the PFC reference, with separate staging/production virtual hosts and immutable archive delivery; see [ADR 083](../architecture/adr-083-astro-static-delivery.md). The application-specific release build packages only the explicitly declared publication files in `site/` with identity metadata outside that document root. Preview is a local diagnostic server, not a production deployment mechanism. Server activation, actual publication and staged acceptance must be verified separately; Cloudflare Workers/Pages delivery, a real CMS/admin projection and product costs remain unverified alternatives.

## Acceptance criteria

- [ ] Approved rendering/runtime/delivery choice, authority boundaries and public indexing policy reflect the brief rather than mandating the example.
- [ ] Shell/layout, semantic pages, navigation, identity and real missing-page behavior are verified on desktop/mobile. Static HTML/metadata and assets render without unnecessary client runtime or external requests.
- [ ] Pinned local formatting/lint/typecheck, DB-free checks and native build pass. Inspect the exact static artifact and verify representative routes/status, metadata, assets, noindex/indexable policy as applicable, navigation and negative routes.
- [ ] If publication/admin is selected, verify authorized published projection, draft/private exclusion, invalid content, failed publication, cache freshness, unpublish and rollback; deny unauthorized access and do not expose secrets.
- [ ] If SSR or interactive integrations are selected, verify safe input, authorization, error/timeouts, data/cache isolation, consent and actual target-compatible runtime; do not infer these from local static tests.
- [ ] Before deployment acceptance, verify actual approved host, revision, routing, canonical/indexability, headers, TLS, cache and recovery. Report actual outcomes in issue/PR, including NOT RUN for provider checks not executed.

## References

- [Astro project structure](https://docs.astro.build/en/basics/project-structure/)
- [Astro layouts](https://docs.astro.build/en/basics/layouts/)
- [Astro on-demand rendering](https://docs.astro.build/en/guides/on-demand-rendering/)
- [Astro TypeScript](https://docs.astro.build/en/guides/typescript/)
- [Astro editor setup](https://docs.astro.build/en/editor-setup/)
- [Astro Cloudflare deployment](https://docs.astro.build/en/guides/deploy/cloudflare/)
- [Cloudflare Workers Astro guide](https://developers.cloudflare.com/workers/framework-guides/web-apps/astro/)
- [Cloudflare Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/)
- [Cloudflare HTML handling](https://developers.cloudflare.com/workers/static-assets/routing/advanced/html-handling/)
