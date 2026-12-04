# syntax=docker/dockerfile:1
# Keep the Node version aligned with .nvmrc; Corepack uses packageManager.
FROM node:24.20.0-bookworm-slim AS builder
WORKDIR /workspace
ENV NEXT_TELEMETRY_DISABLED=1 TURBO_TELEMETRY_DISABLED=1

COPY . .
RUN corepack enable && HUSKY=0 pnpm install --frozen-lockfile
# No runtime credentials or network access during checks or compilation.
RUN --network=none pnpm check && pnpm build:web
RUN mkdir /artifact && tar -czf /artifact/web-standalone.tar.gz -C apps/web/.next/standalone .

# Export one portable tar archive; this is not a production runtime image.
FROM scratch AS artifact
COPY --from=builder /artifact/ /
