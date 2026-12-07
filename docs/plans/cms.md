# CMS and Editorial Lifecycle Implementation Plan

## Purpose and applicability

This is an optional blueprint for products that need staff-managed content: articles, pages, catalogs or other editorial entities selected by the brief. Extend the existing [Web Foundation](web-foundation.md) and [Admin Panel](admin-panel.md) where applicable. The admin plan covers the protected interface; this plan covers content ownership, editing, publication and the public read boundary. The [Content Import Lifecycle](../agents/content-import.md) governs explicit imports, not daily editing or publication.

CMS-first means that real content belongs in the approved canonical data and media stores, independently of code releases. It does not require every product to build a CMS or every site to share a CMS. Do not treat the reference application's demonstrations as product content.

## Prerequisites

- Agree on the content types, audiences, sites, languages, public URL scheme, editorial capabilities, workflow and publication freshness requirements. Identify the authoritative model, existing content, media, integrations and migration ownership.
- Select the administration topology, identity and resource permissions using the applicable [Admin Panel](admin-panel.md), [RBAC](rbac.md), [Login First](login-first.md) and provider plans. For a shared administration interface, explicitly scope permission to the site/product and content type.
- Identify the selected renderer, editor format, media boundary, public delivery model and SEO rules. Decide whether preview, review, history, scheduling or multi-site delivery is actually required.
- Follow [Database](../agents/database.md), [Content Import](../agents/content-import.md), [Environment Configuration](../agents/environment.md), [Testing](../agents/testing.md), [Build and Runtime](../agents/build.md) and [Technical SEO](../agents/seo.md). This blueprint does not authorize access to real content, migration, provider configuration or deployment.

## Implementation sequence

### 1. Define content models and their ownership

Use the smallest domain model required by the product. Determine which fields are shared across translations, which are localized, and which are publication-specific. Keep a stable internal content ID independent of the human-readable slug, language, title and URL. Do not create a generic entity-attribute-value CMS, duplicate existing domain models or move all configuration into editable content by default.

| Concern                         | Recommended baseline                                                                                                                                                            |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Content types                   | Explicit schema for selected pages, articles or domain entries; required fields, limits, allowed relations and rendering contract.                                              |
| Shared identity                 | Internal ID, site/type ownership, taxonomy or other shared fields where justified; scope uniqueness to the approved domain.                                                     |
| Localized version               | Locale, title, body, excerpt, localized metadata and publication state as needed; define locale fallback and missing translation policy.                                        |
| Taxonomy                        | Categories and tags only if useful; stable IDs, uniqueness, translated labels, validated assignments, usage-aware archival and explicit slug policy.                            |
| Media                           | Reference approved asset IDs with appropriate access, alt text and purpose; validate ownership and public eligibility, not arbitrary filesystem or external URLs.               |
| Navigation and reusable content | Model editable menus or shared sections only if selected; validate destinations, hierarchy and references, detect cycles, and omit unavailable entries from public projections. |

Choose a consistent canonical/localized slug policy with unique route constraints. Decide shared versus independently localized taxonomy, translation relationships and ordering. Do not silently create categories or overwrite content during imports; follow the existing import and seed lifecycles. Content author attribution is distinct from the verified staff actor performing an edit.

Keep authoritative records and write services in their owning domain. A site selector is not authorization. Independent frontends consume only explicitly published data through the approved service or publication mechanism; do not share writable copies of schemas merely to connect an admin to multiple sites.

### 2. Establish a deliberate editorial workflow

Choose an explicit state model: a simple product may publish directly; a richer product may distinguish draft, review, published and archived/unpublished. Define transition permissions, required input, visibility and recovery. The names and implementation of these states are product decisions.

- Where draft editing of published content is supported, separate the working version from the currently published revision or equivalent public projection. Saving a draft, auto-saving, starting review and restoring history must not implicitly alter public content. Publishing is a deliberate authorized transition, not a side effect of a generic update.
- Validate required content, references, language, author/media eligibility, URL conflicts, SEO fields and state at the server publication boundary. Apply the appropriate product/locale scope for each action. If approval is required, it must correspond to the exact approved version; changes invalidate stale review.
- Define unpublish, archive and permanent removal separately. Handle dependent navigation, taxonomy usage, shared assets, other translations, existing URLs and redirects explicitly. Confirm destructive or public-impact actions and display their scope; do not automatically publish other locales or remove shared assets.
- Capture the authoritative staff identity and minimal audit metadata for significant transitions; never use client-provided actor IDs or the selected author as the acting editor. Follow the approved retention and privacy policy. Where scheduling is required, use explicit timezone semantics, transactional state/version checks and idempotent scheduled publication. Do not introduce a scheduler solely for a simple CMS.

### 3. Build the editor and rendering contract

Reuse the approved MUI/admin forms, list/search/filter/pagination, loading/error/feedback and accessibility conventions. Present actual locale/status, saved/publication state, required field errors and unsaved changes. Preserve valid unsaved input on failure; confirm navigation or destructive operations where needed. Support keyboard, touch and responsive layouts appropriate to editorial tasks.

Choose plain text, Markdown, structured blocks or an approved rich-text editor based on content requirements, renderer fidelity, accessibility, import/export needs and maintainability. **Recommended rich-text editor: BlockNote** for React/Next.js block-based editorial workflows, based on its use in HAIOK for Blog, Wiki and Static Pages. This is a preferred option when rich editing is needed, not a required dependency or a reason to replace a suitable existing editor.

When selecting BlockNote, use the compatible approved versions of `@blocknote/core` and `@blocknote/react`, with `@blocknote/mantine` as the proven HAIOK UI adapter or another supported adapter if justified. Keep it in a client-only editor boundary, dynamically imported without SSR where necessary; integrate the existing theme and media APIs without changing the surrounding MUI shell. Keep structured block JSON as the canonical editable representation when full fidelity is needed. For Markdown-owned content, restrict the supported subset and explicitly test import/export round trips: BlockNote Markdown conversion is lossy, so do not silently overwrite original content on conversion failure or unintended loss. Validate stored blocks and render the public projection through the approved safe renderer rather than trusting editor output. Verify keyboard/mobile, light/dark theme, media integration, and persisted structure before adoption.

- Define a versioned format/contract where necessary; validate structure, allowed node types, marks, links, embedded content, references, character/size limits and field constraints on the server. Preserve original content when migrating formats; verify conversion and rendering before adopting a new format.
- Treat editable content, even staff-entered content, as untrusted for rendering. Use context-appropriate escaping and safe rendering; if HTML is supported, apply an approved sanitizer and restrict dangerous markup, URL schemes, inline scripts and embeds. Do not execute MDX or arbitrary expressions/code from editorial data. CSP is defense-in-depth, not a substitute for validation and rendering safety.
- Share the authorized presentation/rendering contract between public and preview surfaces where feasible. Validate headings, semantic content, links, alt text and responsive output. Do not create a second public design just to preview content or claim preview fidelity that has not been verified.
- Keep media editing, storage, upload limits, access and cleanup in the appropriate media boundary; do not store secrets or private attachments in public directories. A draft media reference must not make its file publicly accessible.

### 4. Implement revision and concurrency semantics when justified

Define whether simple replacement is sufficient or explicit version history is needed. For history, capture immutable validated snapshots of the applicable fields, locale, version, action, actor reference and time according to the retention policy. Preserve an initial baseline for existing content when introducing history; do not fabricate earlier revision history.

Use optimistic concurrency (expected version/ETag or equivalent) and appropriate database constraints/locks. If localized edits share canonical fields, check both relevant locale version and shared-field version or an equivalent single atomic boundary; a stale edit in another locale must not overwrite shared taxonomy, author or routing data. On conflict, reject without mutation and allow deliberate reload/compare/reapply.

Commit the domain mutation, applicable revision and audit atomically where possible; failure must not leave a misleading history entry. Restoring a revision creates a new working version rather than rewriting history, and follows the same authorization, validation and conflict checks as an ordinary save. Define whether restoring shared fields is allowed; restoring one translation must not overwrite unrelated data. A rollback of an application release is not a rollback of CMS content.

### 5. Protect editorial preview

Select the simplest preview boundary for the product. Preview is an authorized read of a specific draft, saved revision or explicitly supported unsaved snapshot, not a public sharing feature.

| Topology                           | Appropriate approach                                                                                                                                                                                               |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Same protected application         | Resolve the verified editor and content permission server-side; render the scoped draft in a protected route or selected Draft Mode flow.                                                                          |
| Separate admin and public renderer | Prefer an admin-owned protected preview with the shared rendering contract when sufficient. If the actual public renderer is needed, use a separately reviewed browser- and service-authenticated preview handoff. |
| Static frontend                    | Use a protected preview runtime or authorized renderer if required; never put drafts into the public static build or a public preview artifact.                                                                    |

Next.js Draft Mode changes rendering/cache behavior, not the editor's authority. Verify the active identity, permission, site, content ID, locale and revision before enabling preview and at each draft read, including direct requests, refreshed pages and alternate API/RSC paths. Use short-lived purpose-bound authorization and fail closed on expiry, logout, revocation or unavailable dependencies. Do not grant preview access solely from a query parameter, a static secret, a draft-mode cookie or a guessable content ID.

For a cross-origin handoff, define who owns staff authorization and who renders the draft. Use established protocol mechanisms and explicit approval for the exact flow: browser-bound transaction, short-lived single-use scoped authorization code with replay protection, validated fixed callbacks and independently authenticated server exchange as appropriate. The receiving renderer must enforce scope, prove the requester is authorized, and honor revocation; do not share admin cookies or session secrets across public origins. Never place raw content, long-lived bearer credentials or provider secrets in a preview URL. Avoid custom cryptography; validate the threat model and negative scenarios before enabling production access.

Keep preview responses private/non-cacheable throughout the browser, application, proxy and CDN. Exclude them from sitemap, hreflang/public search, analytics and PWA caches. Use noindex as defense-in-depth, not access control. Unsaved preview is optional: validate and bound snapshots, restrict access/expiry, avoid exposing them in URL/logs, and ensure preview alone has no persisted publication effect.

### 6. Publish public content and coordinate cache invalidation

Expose an explicitly published projection, not the generic editorial detail query. Public reads, lists, search, navigation, related content, localized alternatives, metadata, feeds, structured data, sitemap and assets must consistently respect the selected site's visibility and published revision. Exclude drafts, future/suspended content and unpublished locale variants, including indirect references and aggregate results.

Choose delivery topology independently of edit topology:

- For a dynamic app, read the authoritative published projection server-side; use an explicit public cache keyed by the relevant site/locale/content identity if justified.
- For cached/ISR rendering, use the selected framework's supported on-demand revalidation/invalidation and verify actual semantics for the installed version. Invalidate all dependent routes/projections after successful commit, including taxonomy and old/new slugs. Distinguish stale-while-revalidate from immediate removal where necessary.
- For static or separate frontends, publish a versioned public snapshot or trigger an authenticated build/revalidation using only the published version. Define retry, ordering, acknowledgement and reconciliation when delivery fails. Prevent a delayed older event from replacing a newer publication. Avoid automatic code deployment for every edit unless the selected publishing mechanism requires it.

Distinguish editor save, publication commit and public propagation. Report completion only for the stage actually achieved; surface pending or failed propagation and safe recovery. Define bounded freshness appropriate to the brief, explicit urgent takedown/cache-purge behavior and handling of stale CDN/static copies. Ordinary restoration may select a prior approved published revision but must not undo an intentional removal or expose private data. Never depend on a periodic stale cache alone for a confidentiality-sensitive takedown.

Build public canonical URLs, headings, approved metadata, JSON-LD, hreflang and sitemap from published content under [SEO Foundation](seo-foundation.md), [Internationalization](i18n.md) and the SEO rules. Handle URL changes with an approved redirect history and collision checks; avoid loops, redirects to drafts, fabricated translations or silently breaking indexed URLs. Unpublished or removed URLs follow the agreed 404/410 or valid replacement redirect policy, not a blanket redirect to home.

### 7. Verify delivery and content operations

Build code without real credentials, provider calls or direct access to the working/production database under the existing build canon. If a production content snapshot is necessary for static publication, agree on a distinct authorized content-delivery/publication workflow; never commit exports or real content to Git. DB-free smoke must not bypass staff authorization or expose real/editorial content.

Use synthetic authorized test identities and explicitly approved isolated data/media targets for persistence, concurrency, preview and publication tests. Follow existing migration/import safeguards, verify the schema baseline and clean up exactly the created fixtures. Ensure content remains independent of release artifacts unless explicitly included in an approved public publication snapshot.

## Alternatives and constraints

- For a small site with only a few fixed pages, use its approved content workflow rather than building a general editorial system. A separate CMS vendor or headless CMS is valid if selected by the owner; do not duplicate its authoritative records.
- Direct publish, draft/review, history, taxonomy, menu editing, rich-text editor, scheduled publication, previews and multi-site delivery are independent capabilities. Adopt the minimal required set.
- An embedded admin or a shared admin may use the same editorial principles. No particular URL, CMS library, database layout, renderer, deployment platform or workflow status names are imposed.
- This plan does not replace migration, import, security, media lifecycle or SEO rules. Do not add fixtures, frameworks or background infrastructure merely to demonstrate the plan.

## Acceptance criteria for an adopting project

Apply the relevant scenarios and document why any are not applicable.

| Verification                                  | Expected result                                                                                                                                                                                                                                                            |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit: content/locale/route contracts          | Required fields, formats, references, allowed URL schemes, slugs, ownership and locale/state constraints validated; malformed or unsafe content cannot reach an unsafe renderer.                                                                                           |
| Unit/component: editor and rendering          | Approved editor, responsive/keyboard behavior, safe rendered Markdown/blocks/HTML where selected, unsaved/cancel/error handling, valid input preservation and explicit publish/unpublish actions.                                                                          |
| Integration: editorial writes                 | Authorized create/edit/review/publish/unpublish succeed for allowed scope; forbidden transitions, invalid references, missing locale, slug collisions and unauthorized staff fail without side effects.                                                                    |
| Integration: history and concurrency          | Competing same- and cross-locale changes cannot silently overwrite newer data; failure is atomic; applicable restore creates a new authorized revision without unintended publication or shared-field mutation.                                                            |
| Integration/E2E: preview boundaries           | Anonymous, wrong-site/role/locale/revision, expired/revoked or replayed authorization cannot read drafts; approved preview is non-cacheable and not a mutation; cross-origin exchange tests cover browser/service binding and redirect rejection if selected.              |
| E2E: public projection and SEO                | Draft saves do not change public content; selected publication/unpublication is reflected in detail/list/navigation/search/metadata/sitemap/alternates/assets, including missing translations and URL changes; direct calls and incognito cannot expose protected content. |
| Integration/release: propagation and recovery | Commit vs cache/publication failure are distinguished, affected projections reconcile, duplicate/out-of-order events cannot regress content, urgent takedown and release rollback do not resurrect unpublished data.                                                       |
| Release/security verification                 | Existing quality/build gates pass, DB-free smoke fails closed, isolated synthetic test targets used; no draft or secret in public caches, builds, logs, URL tokens or telemetry.                                                                                           |

Record actual verification evidence and unexecuted checks in the adopting issue/PR. This documentation does not establish that a specific product has implemented or verified its editorial workflow.

## References

- [BlockNote with Next.js](https://www.blocknotejs.org/docs/getting-started/nextjs), [Getting Started](https://www.blocknotejs.org/docs/getting-started) and [Format Interoperability](https://www.blocknotejs.org/docs/foundations/supported-formats)
- [Next.js Draft Mode guide](https://nextjs.org/docs/app/guides/draft-mode) and [draftMode API](https://nextjs.org/docs/app/api-reference/functions/draft-mode)
- [Next.js revalidatePath](https://nextjs.org/docs/app/api-reference/functions/revalidatePath) and [revalidateTag](https://nextjs.org/docs/app/api-reference/functions/revalidateTag)
- [OWASP Cross Site Scripting Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Cross_Site_Scripting_Prevention_Cheat_Sheet.html)
- [OWASP Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html)
- [Google Search Central: localized versions](https://developers.google.com/search/docs/specialty/international/localized-versions) and [canonicalization](https://developers.google.com/search/docs/crawling-indexing/canonicalization)
