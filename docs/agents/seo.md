# Technical SEO and Structured Data

## Applicability

- Determine the page's purpose, audience, access requirements and approved indexability before implementing it. Public-facing content should have a semantic, discoverable representation; private, authenticated, internal, preview, test and demonstration pages MUST NOT be made public solely for SEO.
- Do not equate discoverability with authorization. Use real access controls for confidential resources. Indexing and external publication require the owner's approval. Keep framework-specific code and product-specific budgets in implementation plans or project configuration.

## Semantic content and metadata

- Use semantic HTML landmarks and meaningful headings. A regular content page SHOULD have one primary visible H1 describing its content, followed by a logical H2–H6 hierarchy. This is an editorial and accessibility convention, not a claim that multiple H1s cause a search penalty. Do not use heading tags only for styling; distinguish document headings from menus, logos and dialog labels.
- Use descriptive, distinct HTML titles and meta descriptions for applicable public pages. Share a concise brand template where appropriate; avoid boilerplate, keyword stuffing and misleading text. Titles, descriptions and visible content should describe the same subject. Search engines may generate different title links and snippets; do not promise fixed display lengths or rankings. Do not add meta keywords as an SEO requirement.
- Set the document language, meaningful image alternative text, crawlable internal links and reasonably accessible, responsive content. Preserve the semantic HTML and metadata in the server-rendered response where the stack supports it; verify actual responses, not just client code.
- Supply coherent Open Graph and Twitter/X Card metadata for shareable pages where applicable, using approved public images with suitable dimensions and alternative text. Do not invent identities, images, author profiles or claims.

## URL identity and crawling

- Establish an explicitly approved absolute HTTPS origin and indexability policy, independent of build identity. Default non-public environments to non-indexable; never infer permission to index from request Host headers, the framework's production mode or a deployment name.
- Use one self-referential absolute canonical URL for an indexable page, consistent with internal links, redirects and sitemap. Canonicalize tracking or other non-content-changing parameters to the same page. Preserve distinct content URLs when filters or pagination are meaningful; do not canonicalize all paginated pages to page one. Do not use noindex to select between equivalent indexable URLs.
- Return actual HTTP status codes: 200 for available content, 301/308 for permanent moves, 302/307 for temporary moves, 404/410 for absent or removed content as appropriate. Avoid redirect loops, chains and soft 404s. For language variants use stable distinct URLs, self-canonicals and reciprocal hreflang including a self-reference; use x-default only when relevant. Do not emit invented translations.
- Generate sitemap entries only from approved, accessible, indexable canonical 200 URLs; use real lastmod only if reliable. Exclude duplicate, private, test, error and demo routes. Keep robots.txt and page-level or HTTP robots directives consistent with policy.
- Do not use robots.txt to prevent indexing. A crawler must be able to fetch an otherwise public page to see its noindex directive. Use authentication or network access restrictions for private content; crawling restrictions may separately reduce unnecessary crawling.

## Structured data

- Use applicable Schema.org types and properties based on visible, truthful public content. Prefer JSON-LD when supported. Match entity identity, canonical URLs and language; use stable identifiers and reference related entities instead of inventing duplicates.
- Generate JSON-LD on trusted server-side or static inputs, with safe serialization for a script context. Never concatenate raw untrusted HTML or interpolate raw JSON into executable markup; escape HTML-sensitive characters and test hostile inputs. Do not expose personal, private or synthetic data as real public entities.
- Verify vocabulary and data consistency separately from search-engine rich-result eligibility. Only use a supported rich-result type when its actual requirements are satisfied. Never invent reviews, ratings, prices, offers, organizations, credentials or authors. Valid structured data does not guarantee rich results or rankings.

## Verification

- Check rendered HTML, heading hierarchy, title, description, canonical, share metadata, JSON-LD, sitemap, robots and HTTP statuses in the actual target-compatible artifact. Test enabled and disabled policy, invalid configuration, duplicates and missing routes, and desktop/mobile behavior.
- Reuse the project's existing unit, release E2E and audit tools. SEO score gates MUST distinguish deliberately indexable routes from intentional noindex routes; a low score caused by correct noindex is not a reason to enable indexing. Verify the intended indexability separately. Agree project-specific thresholds before enforcement; preserve existing performance/accessibility budgets.
- Use Schema Markup Validator to inspect vocabulary and Google Rich Results Test for supported features when appropriate. Obtain separate approval before sending URLs or data to third-party tools, registering a public property or submitting a sitemap. Record actual verification evidence in the corresponding issue and PR, not in README or implementation plans.

## References

- [Google Search Essentials](https://developers.google.com/search/docs/essentials)
- [Title links](https://developers.google.com/search/docs/appearance/title-link)
- [Canonical URLs](https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls)
- [noindex](https://developers.google.com/search/docs/crawling-indexing/block-indexing)
- [Sitemaps](https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap)
- [HTTP status codes](https://developers.google.com/crawling/docs/troubleshooting/http-status-codes)
- [Localized versions](https://developers.google.com/search/docs/specialty/international/localized-versions)
- [Structured data guidelines](https://developers.google.com/search/docs/appearance/structured-data/sd-policies)
- [Schema.org](https://schema.org/)
