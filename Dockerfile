# syntax=docker/dockerfile:1
# Keep the Node version aligned with .nvmrc; Corepack uses packageManager.
FROM node:24.20.0-bookworm-slim AS builder
WORKDIR /workspace
ENV NEXT_TELEMETRY_DISABLED=1 TURBO_TELEMETRY_DISABLED=1

COPY . .
RUN corepack enable && HUSKY=0 pnpm install --frozen-lockfile
# No runtime credentials or network access during checks or compilation.
ARG APP_PACKAGE=@pfc/web
ARG APP_OUTPUT=apps/web/.next/standalone
ARG APP_ARTIFACT=web-standalone.tar.gz
RUN --network=none pnpm check && pnpm exec turbo run build --filter="$APP_PACKAGE"
# Identity is generated only while packaging the exact committed build, not at runtime.
ARG APP_NAME
ARG APP_ENTRYPOINT
ARG SOURCE_REVISION
ARG RELEASE_ID
RUN node scripts/write-release-identity.mjs "$APP_OUTPUT" "$APP_ENTRYPOINT" "$APP_NAME" "$SOURCE_REVISION" "$RELEASE_ID"
RUN mkdir /artifact && tar -czf "/artifact/$APP_ARTIFACT" -C "$APP_OUTPUT" .

# Export one portable tar archive; this is not a production runtime image.
FROM scratch AS artifact
COPY --from=builder /artifact/ /
