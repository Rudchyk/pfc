# PWA Foundation Implementation Plan

## Purpose and applicability

This is an optional implementation blueprint, not unconditional agent policy. Use it only when the project owner selects PWA support. Adapt branding, path scope, hosting, device support, privacy requirements and offline behavior to the product. The PFC reference uses Next.js App Router and its existing responsive MUI shell, a native Web App Manifest and a small dependency-free service worker. Installability does not require offline-first data or a service worker on all browsers.

## Prerequisites

- Complete the [Web Foundation](web-foundation.md) basic web identity (SVG favicon, compatibility ICO and Apple touch icon). Reuse the existing source artwork and metadata; these are required independently of PWA. Confirm the approved web foundation, deployment origin and base path, supported mobile/desktop browsers, and product identity (name, colors, icon source, language). Use the actual product brand rather than the PFC demo mark.
- Use HTTPS in deployed environments; localhost and loopback are suitable for local verification. A phone accessing an ordinary HTTP LAN address is not equivalent to localhost. Use an approved HTTPS test origin for physical-device checks; do not expose a DB-backed local runtime publicly.
- Agree on offline behavior and the service worker scope, update and removal strategy before implementing. A worker is optional for a manifest-only install experience. Consider authentication, shared origins, private routes and data sensitivity explicitly. Do not assume PWA installation authorizes notifications, analytics or other permissions.

## Implementation sequence

### 1. Manifest and application identity

Use the framework's native manifest support (Next.js `app/manifest.ts` or `app/manifest.webmanifest`). Set a stable `id`, `name`, `short_name`, `description`, `lang`, `start_url`, `scope`, `display: standalone`, `background_color`, `theme_color`, and icon array. Resolve paths against the actual deployment; avoid launch URLs containing tracking IDs, secrets or transient state. Do not change identity or scope on routine releases. Omit related native app preference unless specifically selected. Confirm all public pages reference the manifest and that it and its assets are served with correct types without authentication or redirects.

Provide opaque or appropriate transparent PNGs at 192 × 192 and 512 × 512 for ordinary icons, a separately designed maskable PNG (512 × 512 in the reference) with an opaque background and essential artwork inside the central circular safe zone of radius 40% of icon width, derived from the same approved source artwork. Reuse the Web Foundation Apple touch icon and both favicons without relocating them to PWA-specific storage or duplicating metadata; keep source artwork and derivative assets version-controlled. Verify dimensions, visual cropping and contrast rather than simply declaring a size in JSON. Optional screenshots and shortcuts require a product decision; avoid placeholder marketing assets.

### 2. Mobile-first installation

Expose a clearly labeled, accessible install action in the existing responsive application shell; the reference uses a 44-pixel minimum touch target in the footer and a catalog demo. Never bring up an automatic application-controlled installation dialog. Capture `beforeinstallprompt` if provided, prevent its default promotion, retain the event only until its single use, and invoke `prompt()` directly in the user's click. Handle acceptance, dismissal, absence and failure. Hide the action when standalone mode (including the Apple standalone flag) or the installation event confirms it. The native prompt is non-standard and browser-controlled; do not promise it on every visit.

When no native prompt is available, show concise manual instructions: Android Chrome or supported desktop browser via its install/add-to-home-screen menu; iOS/iPadOS Safari via Share, Add to Home Screen, enable Open as Web App if offered, then Add. Menus and support vary by OS/browser/version; continue to support ordinary browser use. Verify standalone launch and the icon on actual target devices; check the existing responsive layout, orientation, keyboard, accessibility and safe areas. Do not lock orientation or disable pinch zoom. A mobile emulation profile cannot install an operating-system app or prove iOS support.

### 3. Service worker and offline fallback (if selected)

Use a stable same-origin worker URL within the intended scope. The PFC root-mounted reference serves `public/sw.js` at `/sw.js`, registers scope `/` in production mode only when the page is secure and the API supported, using `updateViaCache: none`. Serve script with correct MIME and no-cache/no-store response headers; ensure the deployment proxy preserves that behavior. Do not add unrelated PWA packages or new package scripts for this baseline. On registration failure the application remains a normal web app.

The reference is online-first and deliberately not offline-first. Pre-cache only the standalone public `public/pwa/offline.html` using an explicit same-origin URL with credentials omitted and redirects refused; fail installation if that static document cannot be retrieved. It must be self-contained, accessible and usable without JavaScript, remote fonts, application shell or other assets. Intercept only same-origin GET document navigations within the application, excluding API, framework/static and PWA asset paths. Fetch navigation from network without a stored HTTP response; return actual HTTP errors unchanged, and only on network failure return the offline document (or an explicit unavailable response if cache storage was evicted). A retry link navigates online to the same requested URL. Offline first visit is not guaranteed; activation and one successful online visit are prerequisites. Existing open pages may retain their already rendered state; this baseline provides fallback on full document navigation, not offline App Router transitions or mutation recovery.

Do not cache server-rendered application documents, RSC responses, APIs, authenticated/tenant-specific resources, user content, mutation requests or external analytics. No queued writes, background sync or push. Leave static build files to normal HTTP/framework caching, and honor server cache policies. If a product chooses a richer offline strategy, review an explicit immutable public asset allowlist and bounded cache lifetime separately. Keep account/logout isolation and cache ownership explicit. Never blanket-cache requests, even for public-looking paths.

### 4. Updates, activation and retirement

Use a cache namespace specific to the product/scope (reference `pfc-pwa-offline-v1`). Bump its version together with changes to the worker or offline document so the worker bytes change. Installation prepares the new version without deleting the current cache; the normal waiting lifecycle allows current controlled windows to finish. Do not call `skipWaiting` or force reload active sessions; after old controlled windows close the new worker activates, deletes obsolete caches belonging only to its own namespace, and claims clients. New network responses always come from the deployed application. Test same-origin revision A → B with an old controlled window and a new window; verify waiting, close old clients, retry/reopen and confirm only the current owned cache remains. Do not change or purge other apps' caches. If removing PWA support, ship an explicitly approved retirement worker at the same URL to unregister its own scope and remove only owned caches; deleting the script alone is not a retirement plan.

### 5. Release and verification

Use the existing build/runtime pipeline. The standalone artifact must contain the manifest route, PNG assets, worker and static offline document; verify response headers and correct URLs on the actual verified target-compatible release. For Next.js review the installed framework docs and current official documentation; adapt metadata and headers to the target version. Test using local loopback for automated browsers, and approved HTTPS for physical devices. Do not modify performance budgets simply to fit added PWA assets.

Suggested acceptance criteria (adapt before implementation):

- [ ] Independent Web Foundation identity unit/E2E checks remain valid with service workers blocked. PWA unit tests verify the declared icon set, purposes and actual PNG signatures/dimensions; PWA E2E checks the manifest and served PWA files separately.
- [ ] Manifest and all assets return successfully with correct MIME and measured dimensions; `id`, `start_url`, `scope` and display are consistent with the actual deployment.
- [ ] Android/Chromium native install action or manual menu and iOS Safari manual installation are verified on supported physical devices; launch from icon is standalone, readable and responsive.
- [ ] Native prompt is user-driven, single-use, dismissible; manual guidance works when unavailable, and action is absent in standalone mode.
- [ ] Production worker becomes active and controls expected pages; no dev registration; script MIME and no-store headers survive the proxy. Ordinary online behavior remains intact.
- [ ] Offline full navigation shows only public fallback; reconnect and retry restores live content. Cache inspection shows only explicitly owned static fallback, no API, RSC, TODO or authenticated responses; writes remain online-only.
- [ ] Version A/B update uses normal waiting lifecycle without forced reload or broad cache deletion; retirement strategy documented.
- [ ] DB-free unit/component, existing Linux E2E desktop/mobile, Lighthouse budgets and native build pass per project rules. Browser installation chrome and physical device checks are separate from automated emulation. Record actual revisions, checks and unexecuted results; no generated reports are committed.

## References

- [Next.js PWA guide](https://nextjs.org/docs/app/guides/progressive-web-apps)
- [Next.js manifest file convention](https://nextjs.org/docs/app/api-reference/file-conventions/metadata/manifest)
- [MDN: Making PWAs installable](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable)
- [MDN: Offline and background operation](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Offline_and_background_operation)
- [MDN: Service worker lifecycle and skipWaiting](https://developer.mozilla.org/en-US/docs/Web/API/ServiceWorkerGlobalScope/skipWaiting)
- [web.dev: Installation](https://web.dev/learn/pwa/installation)
- [web.dev: Installation prompt](https://web.dev/learn/pwa/installation-prompt)
- [web.dev: Maskable icons](https://web.dev/articles/maskable-icon)
- [Apple: Turn a website into an app in Safari on iPhone](https://support.apple.com/guide/iphone/open-as-web-app-iphea86e5236/ios)
