# Analytics & Consent Foundation Implementation Plan

## Purpose and applicability

This is an optional implementation blueprint, not a mandatory agent policy. Select analytics only with the project owner's approval. The reference implementation uses GA4 and Basic Consent Mode v2 in the Next.js App Router application; adapt the UI and route contract to the target project. Consent Mode is a technical control, not a guarantee of legal compliance. Agree on actual privacy disclosures, applicable law, consent categories, retention and any third-party integrations before a live rollout.

## Prerequisites

- Use the approved application framework, environment configuration, quality gate and release lifecycle.
- Decide Basic versus Advanced Consent Mode. PFC selects Basic: no Google tag or analytics requests before affirmative consent or when consent is denied. Advanced mode can send consent-state/cookieless signals and is outside this reference implementation.
- Choose direct `gtag.js` rather than a GTM container for this minimal analytics-only use case. Do not add advertising, user identifiers, remarketing, cross-domain tracking or unrelated vendors.
- Create/select a dedicated GA4 property only after separate authorization. Use a different property for any authorized live test. The reference uses a dummy measurement ID for manual testing through the same consent-gated Google tag path. The Google endpoint is real; a dummy ID is not evidence that no network request or data processing occurs. Automated tests intercept vendor requests.

## Runtime configuration

Read `GA4_MEASUREMENT_ID` on the server at request time; do not inline the GA4 ID into builds or require rebuilding the artifact for a deployment change. Only the validated, non-secret measurement ID may be exposed to the client. The reference has a same-origin no-store configuration endpoint; no analytics configuration is read during the build. Missing, empty or malformed configuration returns a null ID and disables the feature. Do not fetch Google code from that endpoint.

`GA4_MEASUREMENT_ID=G-PFCDEMO01` is the PFC dummy configuration. A syntactically valid ID follows the same consent and tag-loading path; no separate mode variable or special dummy transport is needed. The dummy ID must not be treated as a verified GA4 property. Manual dummy checks may contact the Google endpoint after opt-in; automated tests intercept requests and never contact Google or generate real analytics traffic. Local Linux release runners permit only an empty/missing ID or the agreed dummy ID, not real production IDs. A real ID requires separate owner approval and the property checks below. Runtime files for isolated staging/test are independent of the root development profile. No actual project-specific measurement ID belongs in Git.

## Consent lifecycle

Initialize analytics and all three advertising-related consent signals as denied. Do not load a Google tag, write analytics cookies, or queue measurement events until consent has been granted. On grant, enqueue the denied default and the granted analytics-only update before Google tag configuration and load the tag only after grant. Keep `ad_storage`, `ad_user_data`, and `ad_personalization` denied on every update. Equal, accessible accept and decline controls are available in the consent dialog; closing it without choosing grants nothing. Reopen the settings from the footer. Do not require consent to use the application.

Persist only a versioned choice and expiration (180 days in the PFC reference), scoped to the current origin, measurement ID. Treat expired, missing, corrupt or unsupported records as undecided. A grant for the dummy ID must not transfer to a different property. Do not enable measurement if the choice cannot be written or restored safely. Synchronize consent changes on storage/focus and periodically while the document remains open; check consent before emitting events. Do not extend expiration on read. On withdrawal, disable analytics before the denied update, remove the loaded tag, expire only the reference's host-local analytics cookies and stop future events. Reload the document after successful withdrawal to discard loaded third-party code. If storage fails, keep measurement disabled and show a failure message rather than pretending persistence succeeded. Other technologies, cookie scopes, CMP requirements and policy changes require project-specific review.

## Measurement contract

Explicitly allowlist safe public paths and fixed page titles. Never forward arbitrary URL path segments, query strings, fragments, form values, free text, user IDs or the browser's external referrer. Use an approved sanitized canonical location and previous safe location as the virtual referrer; the reference uses the current origin and static paths. The reference implements manual page views via App Router pathname changes, including the first allowed route after consent, and deduplicates unchanged routes. No retrospective events for pre-consent visits. Unknown routes are not measured. For a product with private routes, review the full document and third-party tag boundary, including automatic collection and URLs, before activation; do not load a tag on documents that must never expose private content.

Configure `send_page_view: false`, disable Google signals and ads personalization, and use a project-specific host-local cookie prefix. In the authorized GA4 property, also disable automatic page-view history tracking and unnecessary Enhanced Measurement events; the code setting alone does not disable automatic history-based page views. Do not use real GA4 until third-party tag behavior and property settings are reviewed. Verify one page view per allowlisted navigation in DebugView only with a separately approved test property. The reference emits one additional `todo_created` event immediately after a successful TODO create mutation, with an empty parameter object. Do not emit on failed mutations, validation, edit, completion or deletion. Do not include title, category, ID or any user input. The product publishes a fixed data-free browser event, and the consent boundary decides whether to send it.

## Verification and rollout

- Test disabled/invalid configuration, default denied, accept, decline, version/expiry, reload persistence, settings reopening, withdrawal, storage failures, route deduplication and safe event payloads using DB-free unit/component tests. Assert no Google tag before consent, correct tag initialization after grant, exactly one custom event per successful create, and no external requests in automated browser tests.
- Use the existing release-level Playwright runner with an authorized isolated staging-test configuration; exercise desktop and mobile. Intercept configuration and prevent external navigation/requests for deterministic browser verification. Check the actual configuration endpoint separately when verifying the runtime environment.
- Run the canonical quality gate, build and verify the actual Linux artifact with the existing build/runtime workflow, and document exact revisions and results. Use existing performance checks for regressions; do not change accepted thresholds without approval.
- Prior to any live rollout, verify GA4 property settings, access and retention, privacy notice, real network/cookie behavior before/after consent and withdrawal, and CSP requirements with separate owner authorization. A successful intercepted or dummy test is not evidence of live property delivery or legal compliance. No automatic enablement after deployment.

## References

- [Google Consent Mode overview](https://developers.google.com/tag-platform/security/concepts/consent-mode)
- [Set up consent mode](https://developers.google.com/tag-platform/security/guides/consent)
- [Google Analytics page views](https://developers.google.com/analytics/devguides/collection/ga4/views)
- [Measure single-page applications](https://developers.google.com/analytics/devguides/collection/ga4/single-page-applications)
- [Next.js environment variables](https://nextjs.org/docs/app/guides/environment-variables)
