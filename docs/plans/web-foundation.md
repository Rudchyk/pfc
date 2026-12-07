# Web Foundation Implementation Plan

## Purpose and applicability

This is an optional implementation blueprint, not an agent policy or a mandatory technology choice. Use it only when the project owner selects it. Adapt scope, framework versions, package names, language, theme, navigation, deployment target, and optional features to the target project. Follow its applicable AGENTS.md and engineering rules.

The reference implementation uses Next.js App Router, React, TypeScript, pnpm workspaces, Turborepo, MUI and Emotion. Database access, authentication, product features and test framework integration are separate plans.

## Prerequisites

- Confirm the target workspace structure, runtime versions, package manager and existing quality tooling.
- Review the project's existing implementation and installed framework documentation.
- Agree on the application package name, routing, UI library, localization, deployment output and acceptance criteria.
- Check actual stable dependency versions and peer compatibility before installation. Use exact direct versions and a generated root lockfile where the project follows this convention.

## Implementation sequence

### 1. Initialize the workspace application

Create a minimal App Router application with TypeScript, a src directory and an import alias. Integrate the existing workspace rather than nesting another repository or lockfile. Keep framework dependencies in the consuming app and shared engineering tools at the workspace root. Remove unwanted starter assets and unnecessary build-time external requests.

Configure scoped development, build, start, lint, typecheck and format commands. If the monorepo uses Turborepo, define the tasks and their dependencies; enable caches only once inputs and outputs have been verified. Integrate compatible Next.js, React Hooks, React/JSX, JSX accessibility and import-resolution rules scoped to the web application without replacing the existing formatter or forcing incompatible peer dependencies. Resolve TypeScript aliases using the application tsconfig and verify that rules work from both the workspace root and application directory. Configure known semantic and polymorphic UI components where applicable. Static accessibility lint does not replace keyboard, focus and browser accessibility checks.

### 2. Set up the UI foundation

If MUI is selected, install the material, Next.js integration and required Emotion packages. Use the compatible App Router cache provider for streamed SSR styles and a single theme provider with CssBaseline. Match the theme initialization script, color-scheme selector, storage key and default mode.

Provide light, dark and system options, persist user selection, and use theme tokens. Prefer neutral defaults and system fonts until branding is specified.

Establish the basic web identity for every application implementing this foundation, including applications without PWA support. Use the approved product identity or a neutral reference mark before final branding. Keep a single editable square SVG source and version-controlled derivatives; do not leave framework starter icons. Provide a scalable SVG favicon, a compatibility `favicon.ico` containing actual 16 × 16, 32 × 32 and 48 × 48 frames, and an Apple touch icon PNG (180 × 180). Register both favicons and the Apple icon in global metadata with correct URLs, types and sizes; ensure they remain available on all normal routes regardless of whether a manifest or service worker exists. Use either the framework's file convention or explicit metadata, not duplicate conflicting declarations. The PFC reference uses `public/mark.svg`, `public/favicon.ico`, `public/apple-touch-icon.png` and root metadata. Configure product branding through the same source artwork for all sizes. PWA install icons and manifest are optional extensions described in [PWA Foundation](pwa-foundation.md).

### 3. Implement the application shell

Create a semantic header, main and footer. Use a flex-based viewport-height shell so the footer stays at the bottom on short pages and follows long content without overlay.

Use the approved responsive navigation pattern; when an application has desktop and mobile variants, share one source of navigation metadata. In the reference pattern, provide a desktop navigation beside the brand and a theme switcher on the right. On narrow screens, place a hamburger before the brand and use a full-width, full-height temporary drawer entering from the left. Mark the current route programmatically (for example, aria-current), close after selection and Escape, preserve focus restoration and use the component library's keyboard and modal focus management. Do not rely on color alone. Avoid hidden duplicate interactive controls in the active accessibility tree.

### 4. Implement feedback and recovery

- Add route-level not-found, error and loading boundaries and an independent global-error document that does not rely on failed root providers.
- Show accessible loading feedback and a reusable skeleton. Place loading/Suspense boundaries at the route segment that actually suspends; a root boundary alone may not show feedback when navigating between nested routes. Verify cold client navigation as well as direct requests. Do not enable prefetch for artificial delays merely to make a demo pass. For imperative global loading, count overlapping operations independently; release tokens in finally blocks and make cleanup idempotent.
- Provide queued notifications for success, info, warning and error, including manual dismissal and automatic timeout. Preserve FIFO order, give each message its own identity and timeout, and prevent stale callbacks from dismissing another message.
- Provide safe recovery actions and do not display internal exception messages or stack traces to users. A retry may fail again; provide an independent way out. Verify the global boundary in production mode because development overlays may mask it. Keep the global fallback usable without root providers, styles, or client-side navigation.

### 5. Add an optional demonstration catalog

In a reference or training application, group demonstrations under /demo and share their metadata between the catalog and navigation. The PFC reference includes 404 (intentionally absent route), error, global-error, loading, global-loading, notifications, layout and theme.

Demonstration failures and delays must be confined to explicitly selected examples. Request-time server examples should not execute during static generation. Disable link prefetching for demonstration routes to avoid triggering intentional failures or delays without navigation. Keep the root global-error trigger limited to its demonstration pathname.

PFC intentionally retains these examples in development and production builds. For a real product, omit them or restrict access before public deployment unless the owner explicitly approves a public demonstration application. Do not add artificial delays or intentional failures to normal product behavior.

### 6. Prepare deployment when selected

For standalone Node.js deployment, configure tracing for the workspace root and package public and generated static assets with the server. Verify actual startup and assets on the target OS and architecture. Do not assume a build produced on one platform is portable to another when native modules are present.

### 7. Document and verify

Document actual developer commands and optional demonstration URLs in the project README. Keep this blueprint separate from mandatory agent instructions. Follow [Testing](../agents/testing.md) and [Build and Runtime](../agents/build.md) for the quality gate, native build and applicable target-release verification. Use the existing test and build entry points rather than introducing duplicates. Exclude generated artifacts from version control; record verification evidence in the issue and pull request, not in the README or this plan.

Suggested acceptance criteria, adapted to the approved scope:

- [ ] Frozen installation succeeds; scoped lint, typecheck and formatting pass, including regression checks for the configured framework rules. The complete repository quality gate and applicable native build pass.
- [ ] DB-free unit tests verify the actual global metadata contract, source SVG, ICO directory/frame sizes and Apple PNG signature/dimensions. Dedicated release E2E on desktop/mobile verifies the actual head links on representative routes, HTTP 200 without redirects, correct MIME and image dimensions/content, independently of service-worker registration. Manually verify recognizability at tab size and actual device/bookmark presentation.
- [ ] Normal routes render without hydration errors; explicit and system themes apply, persist across reloads and react to system preference changes.
- [ ] Desktop navigation and mobile drawer work, including consistent navigation metadata, active routes, close behavior, Escape, keyboard access, focus restoration and responsive layout.
- [ ] Short and long pages place the footer correctly.
- [ ] DB-free component tests verify independent loading tokens, idempotent release and FIFO notifications (manual and timed dismissal). Browser tests verify real route loading and recovery, independent global fallback, no exposure of exception details, and 404. Check that intentional error/delay examples do not run before navigation. Separate reusable UI checks from database-backed business scenarios; do not duplicate tests or impose demo routes on products.
- [ ] Optional demonstration routes are documented and isolated from normal product behavior.
- [ ] If deployment is in scope, the actual target-compatible production artifact is verified independently of the source checkout. Check standalone startup, required public and generated static assets, representative routes and applicable release-level browser and performance checks. A native build or development run is not target-release acceptance.
- [ ] Unexecuted checks are explicitly reported as NOT RUN or BLOCKED; no generated output or temporary fixtures are tracked.

## References

- [Next.js app icons](https://nextjs.org/docs/app/api-reference/file-conventions/metadata/app-icons)
- [Next.js metadata icons](https://nextjs.org/docs/app/api-reference/functions/generate-metadata#icons)
- [MDN: link relations](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Attributes/rel)
