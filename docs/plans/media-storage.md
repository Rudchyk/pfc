# Media Storage and File Lifecycle Implementation Plan

## Purpose and applicability

This is an optional blueprint for products that receive, process, store or serve files beyond version-controlled application assets. Select only the required capabilities: editorial media, user uploads, private attachments, large archives or other product-specific files. Static identity assets such as the application favicon remain part of [Web Foundation](web-foundation.md), not an upload service.

Extend [CMS](cms.md), [Admin Panel](admin-panel.md), [RBAC](rbac.md) and [Account Lifecycle](account-lifecycle.md) where selected. The database and media store are the authoritative sources for real content; Git and application release artifacts are not user-media storage.

## Prerequisites

- Inventory file classes, owners, consumers, allowed input/output formats, sensitivity and visibility, lifecycle/retention requirements, expected sizes, throughput, delivery origins and recovery objectives. Decide whether source originals must survive processing, and whether shared assets can be reused.
- Agree on authentication, resource authorization and upload quotas, processing requirements and visibility transitions. Select a storage topology compatible with the target runtime, replica count, disk capacity, operational backup and deployment model.
- Follow [Environment Configuration](../agents/environment.md), [Database](../agents/database.md), [Content Import](../agents/content-import.md), [Testing](../agents/testing.md), [Build and Runtime](../agents/build.md) and [Technical SEO](../agents/seo.md). This plan does not authorize infrastructure changes, real data access, migrations or deployment.

## Implementation sequence

### 1. Select persistent storage and ownership

| Topology                              | Appropriate when                                                                              | Constraints                                                                                                                                                                                                        |
| ------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Local persistent filesystem           | One approved server/runtime or deliberately shared storage, manageable capacity and recovery. | Use a configured absolute root independent of release directories, least-privilege service ownership and a separate non-public staging area. Account for multi-process concurrency, capacity, backups and restore. |
| Object storage                        | Independent storage, multiple runtimes, direct browser transfer, CDN or growth justify it.    | Use scoped credentials, private-by-default buckets/objects, explicit public delivery policy, verified provider semantics, lifecycle and cost assessment. Separate environment namespaces and authorities.          |
| Existing domain-specific file service | Specialized processing/retention or external data ownership already exists.                   | Reuse its approved service contract and permissions; do not duplicate authoritative files or processing pipelines.                                                                                                 |

Keep uploads outside application source, Next.js public directories, immutable release artifacts and temporary build/container filesystems. Provision actual runtime storage and permissions through the approved infrastructure workflow; never rely on a working-directory fallback in production. Separate development, staging-test and production storage, credentials and backup boundaries. Make missing or unsafe required configuration fail closed.

Maintain an authoritative asset reference (stable internal ID, owner/site/resource relationship, storage key and processing/publication status as necessary). Store only needed metadata such as verified MIME/format, size, checksum, dimensions, creation time, safe display filename, alt text and variant references. Do not treat a URL, raw filename or a client-provided path as identity or authority. Store sensitive metadata only if required; avoid embedding user IDs, personal data or secrets in public keys.

Generate opaque unique storage keys server-side from approved namespaces. For filesystem storage, reject traversal, absolute paths, unexpected separators, encoded/normalized ambiguity and symlink escapes; verify containment of existing paths and parent directories, and prevent untrusted writers from modifying the storage hierarchy. Use safe exclusive writes or atomic replacement of temporary files within the same filesystem when appropriate. For object storage, restrict keys and credentials to the selected namespace and operations; never accept an arbitrary bucket/key or provider endpoint from the browser.

### 2. Validate and stage uploads

Use a server-owned upload contract with allowed file class, authorized target, expected size and limits. Check session, resource ownership/capability, product/tenant scope, method and CSRF/origin protection as applicable before expensive work. Rate-limit and bound bytes, count, total quota, concurrent uploads and processing demand at the appropriate layers. Align proxy, framework and storage limits; do not rely on a client-side limit or Content-Length header alone.

- Allowlist extensions and formats for the actual use case. Validate actual file signature, decoder/parser result and structural constraints; client filenames, MIME types or magic bytes alone are insufficient. Reject malformed, unexpected, active or executable content unless an explicitly approved specialized pipeline safely handles it.
- Stream or bound input before buffering, decoding or unpacking. Apply limits to decoded pixels, dimensions, frames/pages, archive entries, decompressed bytes, nesting, time, memory and temporary disk as relevant. Reject unsafe archive member names, links and special files; extract in an isolated non-public location without path escape. Use supported, maintained parsers and assess malware scanning/content-disarm needs for the file classes.
- Store pending bytes in a private staging/quarantine boundary. Only validated, fully processed and authorized assets become eligible for normal use or publication. Validate generated output as well as input. Do not publicize pending or rejected files by returning a usable public URL.
- Where direct object upload is justified, issue short-lived scoped upload authorization for a server-generated staging key. Enforce size, checksum and content validation at completion, and bind the verified immutable object version or copy to final storage so a still-valid upload URL cannot overwrite admitted bytes. Recheck authorization, target and quota at finalize. Treat presigned URLs as sensitive bearer capabilities, not reusable credentials; never log them or trust a client completion claim.

For ordinary small files a single bounded upload request may be sufficient. Do not introduce resumable sessions, queueing or an object-storage SDK solely for a small CMS or profile photo.

### 3. Normalize images and select derivatives

**Recommended server-side image processor: sharp**, where Node.js raster image processing is selected, based on the existing HAIOK and ToySwap pipelines. Verify supported versions, formats, native target compatibility and deployment/build requirements before adopting it. Client-side preview/cropping improves UX, but server-side validation and processing remain authoritative.

- Define allowed decoded raster types, maximum pixels/dimensions, animation policy, output MIME, quality, aspect, color and alpha requirements per use case. JPEG, PNG, WebP and AVIF are possible choices, not a universal format list. Reject SVG or other active content by default for untrusted uploads unless independently justified and safely served.
- Normalize orientation before crop/resize, strip unnecessary metadata such as EXIF/GPS and account for color management. Bound processing concurrency and output size; keep original bytes only when product requirements justify retention, with separate access and privacy policy. Never apply lossy image conversion or metadata removal to files requiring original fidelity or evidentiary/clinical integrity.
- Generate only useful variants: display image, thumbnail, responsive sizes or social preview where selected. Avoid uncontrolled variant generation and arbitrary transformation parameters; define size/quality presets and version processing rules. Keep filenames/keys versioned or immutable for cacheable variants; use verified dimensions and MIME in metadata.
- Preserve the caller's expected aspect ratio and framing. Distinguish **cover** (fill target, crop excess) from **contain** (fit the entire source, optional padding). White/opaque background and transparent alpha are different output contracts; do not silently lose transparency through JPEG. Ensure orientation, pan/zoom, crop coordinates, preview and final pixels agree on desktop/mobile. Offer explicit choices only for workflows needing them, not a universal cropper.
- If deduplicating by content checksum, scope it to the relevant ownership/visibility boundary and verify the canonical record and object are complete. Use uniqueness and concurrency controls where appropriate. Never expose another owner's asset or its existence through hash matching; separate references and retention decisions from byte identity.

### 4. Support large or interrupted transfers when required

Use streaming, chunked/resumable or provider multipart upload only when the expected file sizes, network behavior and runtime warrant it. Define a bounded upload session with server-issued ID, authorized owner/target, expected size/checksum, part size/count, expiry, state and safe status projection.

The expected conceptual sequence is create, upload parts, inspect/resume, finalize, validate/process, commit, complete; cancellation, expiry and retry are explicit. Verify part lengths/indices/checksums, total size and final integrity; reject conflicting retries, missing/duplicate/overlapping parts according to the protocol. A repeated identical part or finalize request should resolve idempotently. Recheck active permission on session access, part upload, completion and later attachment. A session ID alone is not authorization.

Bound concurrent writes and active sessions per owner, detect disk/storage quota exhaustion, clean abandoned partial uploads without racing active processing and distinguish permanent validation failures from recoverable transport/storage failures. For multiple processes/replicas use a durable shared state and coordination mechanism that actually spans those instances; in-memory locks alone are not sufficient. Restart recovery must reconcile uncertain assembly and processing outcomes rather than re-importing finished files.

Provide accessible progress, cancel, retry/resume, clear safe errors and bounded client memory. A locally completed transfer is not proof of accepted/committed content. For archives, never report completion until the required domain validation/import is complete.

### 5. Serve public and private assets through distinct boundaries

Resolve visibility from authoritative resource relationships and state, not the cosmetic path or storage key. Explicitly publish only intended assets and variants, including CMS media referenced by the published revision. Verify access for original files, thumbnails, downloads, list/search results, HEAD/range requests and image optimization/proxy routes. Guessed IDs, filenames, stale links and shared derivative URLs must not bypass policy.

- Public eligible assets can use an approved static/CDN route or server handler, verified response Content-Type, no-sniff policy, suitable Content-Disposition and cache policy. Use long-lived immutable caching only for keys whose bytes and intended public availability fit that contract.
- Private, draft, moderation-sensitive and revocable media stays outside public roots and public caches. Serve through authorized streaming/download routes or short-lived scoped signed URLs when selected, using no-store and appropriate download headers. Provider-signed URL expiry is not necessarily immediate revocation; use an active authorization gate where required. Avoid inline active content on the trusted application origin.
- Define explicit takedown, unpublish, ownership/permission change and cache purge behavior across application, proxy, CDN and derived assets. Do not rely on noindex or robots as authentication. Do not let Next.js image optimization, remote input fetching, PWA cache or a reverse-proxy alias bypass access restrictions; restrict sources and prevent SSRF where remote retrieval is deliberately supported.
- Use correct image dimensions, alt text, responsive variants and published social metadata for relevant public pages; follow [SEO Foundation](seo-foundation.md). Never send private media URLs, signed tokens, filenames or contents to [Analytics & Consent](analytics-consent.md) or other telemetry.

### 6. Keep database and storage consistent

Database transactions do not roll back filesystem or object-store operations. Define the actual lifecycle and recoverable boundary for create, attach, replace, reuse, detach and erase. For example, stage/validate, write uniquely keyed complete objects, commit metadata and references only when confirmed, then expose the authorized asset. Intermediate or failed work stays inaccessible. A failed commit or uncertain result must not trigger destructive cleanup of potentially committed bytes.

- Use transactional ownership, reference and state checks when linking/replacing files; retain the old valid asset until the replacement is committed. Protect shared assets from deletion while referenced by any approved live or retained revision. Decide whether unlink, archive and physical erase are separate.
- Make cleanup retryable and observable. Persist or reconcile pending compensating work using an existing durable mechanism if needed. Recheck exact key/version, scope, age/state and absence of references under appropriate concurrency protection before removing bytes. Handle concurrent attachment, uncertain commit, retry and already-removed objects safely. Never infer that a failed database lookup proves an asset is orphaned.
- Define a read-only inventory/reconciliation phase for missing objects, orphan candidates, stale pending files, derivatives and incomplete multipart transfers. Use bounded batches, explicit grace periods and dry-run/approval for operational bulk cleanup. Do not expose raw filenames or contents in diagnostics; track safe counts, outcomes and storage capacity. Do not delete unrelated files or use wildcard cleanup across environments.
- Integrate with selected account erasure, archival, CMS revision retention and data disposition policy. Remove or restrict originals and variants, caches and external copies as required. Retention/legal obligations and approved exceptions are product-specific.

### 7. Protect persistence, backup and restore

Include persistent media, metadata and required configuration in the approved server backup/restore design, independent of application release switching and rollback. Document which originals, variants, pending work and metadata must survive, and which derivatives can be regenerated. Define consistency across database and object/file backups using an appropriate snapshot/version or reconciliation strategy, verified integrity and access restrictions. Match recovery objectives to the brief.

Rehearse restoration into isolated storage and database targets using synthetic fixtures. Verify references resolve to the correct bytes, checksums and permissions; detect missing files or stale records, reconcile completed deletions/takedowns before exposure, and ensure expired sessions or pending jobs cannot resurrect removed data. No destructive repair against a live target without the applicable operator authorization.

Keep normal build, DB-free smoke and test harness independent of real storage or credentials. Use temporary approved roots, synthetic files and isolated buckets when actual storage integration is selected. Verify production-compatible native image libraries in the actual target artifact where applicable. Document operational commands and limits in the adopting product README/runbooks, not in mandatory generic rules.

## Alternatives and constraints

- A few small uploads on a single server may require only a validated filesystem service. Object storage, CDN, multipart upload, deduplication, image processing, background cleanup and a media library are individually optional.
- Use an approved specialized storage/processing service when security, fidelity, format or scale requires it. Do not impose raster image rules on documents, medical data, archives or other domain files.
- Client cropping libraries, specific output presets, retention windows, directory names, storage providers and access topology depend on the brief. No required SDK, new service, database table or deployment is imposed.
- Keep user media separate from versioned assets and content import. Do not add media support or real content to the PFC reference implementation merely to demonstrate this plan.

## Acceptance criteria for an adopting project

Apply the relevant scenarios; document why any are not applicable.

| Verification                             | Expected result                                                                                                                                                                                                                                                 |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit: upload/file contracts              | Reject invalid type/content, oversized/corrupt files, excess decoded dimensions, unsafe names, path traversal, unsupported frames/archives and invalid transformation parameters; valid fixtures accepted.                                                      |
| Unit/component: image processing and UI  | Where selected, orientation, contain/cover, padding/alpha, dimensions, output MIME, metadata policy and derivative output match the preview; mobile/keyboard, pending/error/cancel states work.                                                                 |
| Integration: authorization/storage       | Anonymous, wrong-owner/site/role, forged keys, symlinks/escape and invalid origin cannot read/write/attach/finalize outside scope; pending files and private variants inaccessible through all delivery paths.                                                  |
| Integration: storage lifecycle           | Successful writes and references consistent; storage/DB/processing failures, uncertain commit, duplicate/concurrent uploads, failed replacement and shared-asset detach leave safe, recoverable states; retry and scoped cleanup do not remove referenced data. |
| Integration: large transfers if selected | Interrupted/duplicate/conflicting parts, missing parts, checksum mismatch, restart/retry, quota/disk exhaustion and expiry behave as specified; one finalization/import, no partial public object, no active-session cleanup race.                              |
| E2E: public/private delivery             | Approved upload and display/download work on desktop/mobile; unpublished/private assets and stale/guessed links cannot bypass access through HEAD, range, CDN or optimizer; cache and takedown match the policy.                                                |
| Recovery: backup and reconciliation      | Isolated restore verifies exact referenced bytes and permissions, reports missing/orphan candidates, preserves unrelated files and cannot revive erased assets; cleanup is bounded, tested and authorized.                                                      |
| Release verification                     | Existing project-wide gate and native build pass. Real storage tests use approved synthetic isolated targets; no production writes, real files or secret-bearing URLs in logs or telemetry.                                                                     |

Record verification evidence and unexecuted checks in the adopting issue/PR. This blueprint does not establish that any particular product has implemented its media lifecycle.

## References

- [OWASP File Upload Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)
- [OWASP Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html)
- [sharp constructor](https://sharp.pixelplumbing.com/api-constructor/), [resizing](https://sharp.pixelplumbing.com/api-resize/) and [output](https://sharp.pixelplumbing.com/api-output/)
- [Amazon S3 presigned URLs](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html) and [multipart uploads](https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpuoverview.html) (provider examples, not required infrastructure)
