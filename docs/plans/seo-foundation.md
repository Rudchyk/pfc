# SEO Foundation Implementation Plan

## Purpose and applicability

Use this plan for public websites and public-facing sections of web applications. It is a reference implementation blueprint, not a requirement to publish or index internal software. Follow [Technical SEO and Structured Data](../agents/seo.md) and the [Web Foundation](web-foundation.md). The PFC reference uses Next.js App Router; adapt the technique to the selected stack (including static sites or other server-rendered frameworks).

## Prerequisites

- Approve public and non-public routes, production origin, languages, content identity, branding, access controls, social image artwork and canonical URL policy. Keep staging and QA isolated; noindex is not access control.
- Determine which CMS or model owns content, translations and SEO overrides. Use content title/summary as sensible defaults with optional page-specific SEO title/description, not duplicated mandatory fields or invented keywords.
- Agree indexability and SEO acceptance thresholds separately from performance/accessibility budgets. Select an explicit test origin; never use real production credentials or publish test data.

## Implementation sequence

### 1. Semantic content and per-route metadata

Use a landmark structure (header, navigation, main, article where appropriate, footer). Page H1 and SEO title may differ for readability or branding but should describe the same content. Nest headings logically and use ordinary text or labels for non-heading UI. Use actual links for navigation. For a blog post, use a title/summary derived from the actual article or an approved editorial override; an H1 is not a replacement for the HTML title. Do not optimize based on a universal character count.

On Next.js use the root layout for brand defaults, icons, title template and conservative robots defaults. A static route exports a typed `metadata` object; runtime or parameter-dependent routes use server-side `generateMetadata`. In PFC the TODO and demonstration layouts use static route metadata; `/about` uses fixed content with runtime-dependent metadata, and `/about/[topic]` resolves metadata from the same content descriptor as its visible heading. An unknown topic is a true 404: the reference guards the approved paths before the global loading boundary can stream an erroneous 200 (soft 404). Reserve its missing destination for the shared 404 page; verify the actual status, not just the visual error. Avoid inherited canonical URLs that incorrectly point all child pages at the root; set canonical and social URLs explicitly for each approved public page.

Generate Open Graph and Twitter Cards from the same descriptor; use actual approved absolute URLs and actual image dimensions. PFC has an independent branded 1200 × 630 social image at `/seo/social-card.png`. Prefer metadata in the initial HTML head; account for the framework's streaming metadata behavior and check raw HTML. Do not require a JS client to obtain the configured public origin.

### 2. Runtime indexability, canonical URLs and sitemap

PFC uses server-only runtime configuration `SEO_PUBLIC_ORIGIN` (the approved HTTPS DNS origin, without path, query, fragment, credentials or custom port) and `SEO_INDEXABLE=true` (explicit opt-in). Missing/invalid configuration is non-indexable; neither build-time public variables nor inbound Host or forwarded headers determine the canonical origin. One artifact supports both modes, without a rebuild. Deployment must separately enforce the correct host, TLS and access controls. Enable opt-in only in the approved public runtime.

The central public-route allowlist contains only `/about` and `/about/foundation`. All other routes default to noindex; TODO, demos, API and offline fallback are not public content. Derive the absolute canonical URL, social URL, JSON-LD identifiers and sitemap entries from the same allowlist and origin. In disabled mode do not emit canonical, absolute social URLs or public structured data; return an empty sitemap and omit its advertisement from robots.txt. In enabled mode return canonical URLs only, with no fabricated lastmod. The robots file permits crawling so reachable noindex directives can be read; protect actual private data separately. Use framework metadata route handlers with runtime generation so no deployment origin is frozen into the build.

Handle URL variations deliberately: canonicalize tracking parameters to the clean URL; keep distinct content and paginated results self-canonical where indexable; link to preferred variants and use permanent 301/308 redirects for moved URLs. PFC demonstrates `/about-pfc` → `/about` with 308, and a missing topic with 404. Use 410 if the product specifically requires permanently removed content. For translations, use language-specific paths, document lang, reciprocal self-inclusive hreflang with correct language/region codes and same-language canonicals; do not add hreflang until translations exist.

### 3. Schema.org and JSON-LD

Select actual applicable types; they are not all required:

| Type                  | Example of applicability                                             |
| --------------------- | -------------------------------------------------------------------- |
| Organization          | Verified organizational identity and public contact/logo data        |
| Person                | Actual public profile or approved author                             |
| WebSite / WebPage     | Website and an individual content page                               |
| BreadcrumbList        | Visible, real navigation hierarchy                                   |
| Article / BlogPosting | Published editorial content, actual author and dates where available |
| Product / Offer       | Real product identity, publicly visible price/currency/availability  |
| Service               | Actual offered service and provider, where applicable                |
| SoftwareApplication   | Actual application with truthful properties                          |

Use the specific type where appropriate; consult Schema.org definitions and the search engine's current feature requirements. A schema type may be valid without being eligible for Google's rich results. For example, do not fabricate reviews or prices to satisfy a rich-result check.

PFC models its two informational pages as WebPage with a stable ID, name, description, language, URL and a related WebSite. It does not assert a fictitious organization, author, offer or review. Use a typed or validated descriptor from trusted content; serialize via JSON.stringify and replace HTML-sensitive characters with JSON Unicode escapes before inserting into an inert `application/ld+json` script. Never interpolate unescaped CMS markup or trust arbitrary schema fields. Unit-test round-trip and script-closing injection. Include structured data only for the approved visible public content.

### 4. Testing and release

Use the existing quality gate, exact verified Linux artifact and existing Playwright/Lighthouse runners. In normal smoke, verify noindex in the existing Lighthouse routes and retain established performance/accessibility budgets. For a positive test, set the reserved synthetic origin `https://pfc.example` and `SEO_INDEXABLE=true` in the existing approved isolated staging-test runtime file. Start the same artifact and audit it using the same explicit `--env=<path>` option. Verify the selected runtime configuration inside the container without disclosing values; reject other database targets. The explicit audit visits only the two database-independent public routes; it does not access or seed the database. Apply target 95, minimum 90 and required crawlability only when indexing is enabled; otherwise require noindex. Do not invent new performance/resource budgets for these routes. All test request targets remain local loopback, and the declared origin is never fetched or published as a real site.

Playwright desktop/mobile uses the normal verified staging-test runtime. Test default noindex and the enabled contract in separate runs using the exact reserved origin/opt-in in the selected staging-test env file. Check initial HTML head, hydrated DOM, H1/H2, title/description, canonical and sharing tags, JSON-LD data, redirect, 404, robots directives, sitemap exclusion and social image response. Block external browser requests. Unit tests cover invalid origins, allowlist/metadata agreement and XSS-safe serialization. Do not change the DB isolation workflow.

Before public rollout, use [Schema Markup Validator](https://validator.schema.org/) on approved non-sensitive schema markup, [Rich Results Test](https://search.google.com/test/rich-results) for supported features, and [Google Search Console](https://search.google.com/search-console/) for the actual approved property, URL inspection and sitemap submission. Separate vocabulary validity, rich-result eligibility and real indexing outcome. External tools, property registration, DNS and submission require owner approval. Do not claim indexing from local test results.

## Acceptance criteria

- [ ] Semantic and metadata contracts are consistent with the approved content and page types; title template, static and dynamic route examples verified.
- [ ] Public origin/opt-in fail closed when absent or invalid, and no private/test/demo routes are advertised or made indexable; production uses independently approved access controls.
- [ ] Canonical, social metadata, JSON-LD and sitemap agree on the same approved absolute URLs; tracking parameters, permanent redirects and missing routes behave correctly.
- [ ] Structured data matches visible content and safely round-trips hostile input; no fabricated entities, claims or sensitive data.
- [ ] Existing quality gate, native build, target-compatible release, desktop/mobile Playwright and approved Lighthouse thresholds run; external/manual checks distinguished from local validation.
- [ ] README contains current operator instructions; record exact verification and pending checks in issue/PR only.

## References

- [Next.js Metadata and OG images](https://nextjs.org/docs/app/getting-started/metadata-and-og-images)
- [Next.js generateMetadata](https://nextjs.org/docs/app/api-reference/functions/generate-metadata)
- [Next.js JSON-LD](https://nextjs.org/docs/app/guides/json-ld)
- [Next.js robots](https://nextjs.org/docs/app/api-reference/file-conventions/metadata/robots)
- [Next.js sitemap](https://nextjs.org/docs/app/api-reference/file-conventions/metadata/sitemap)
- [Google Search Essentials](https://developers.google.com/search/docs/essentials)
- [Google structured data guidelines](https://developers.google.com/search/docs/appearance/structured-data/sd-policies)
- [Schema.org types](https://schema.org/docs/full.html)
- [Lighthouse indexing audit](https://developer.chrome.com/docs/lighthouse/seo/is-crawlable)
