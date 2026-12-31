# syntax=docker/dockerfile:1
# Keep the Node version aligned with .nvmrc; Corepack uses packageManager.
FROM node:24.23.0-bookworm-slim AS dependencies
WORKDIR /workspace
ENV NEXT_TELEMETRY_DISABLED=1 TURBO_TELEMETRY_DISABLED=1 ASTRO_TELEMETRY_DISABLED=1

# Git is required by the DB-free infra artifact tests (temporary repositories).
RUN apt-get update \
    && apt-get install -y --no-install-recommends git \
    && rm -rf /var/lib/apt/lists/*

COPY . .
RUN corepack enable && HUSKY=0 pnpm install --frozen-lockfile
# Independent DB toolkit: migrations, versioned seeds, content import logic; no real content or runtime credentials.
FROM dependencies AS db-toolkit-builder
RUN --network=none pnpm check
RUN pnpm --filter @pfc/db deploy --prod --frozen-lockfile /db-payload/packages/db
RUN rm -rf /db-payload/packages/db/content \
    && rm /db-payload/packages/db/scripts/db.ts /db-payload/packages/db/scripts/seed.ts /db-payload/packages/db/scripts/content.ts \
    && find /db-payload/packages/db/src -name '*.test.ts' -delete
ARG SOURCE_REVISION
ARG RELEASE_ID
RUN --network=none node --input-type=module -e 'import {writeFileSync} from "node:fs"; const [revision, release] = process.argv.slice(1); if (!/^[a-f0-9]{40}$/.test(revision) || !release.endsWith("_"+revision.slice(0,12))) throw Error("Invalid DB toolkit artifact identity"); writeFileSync("/db-payload/packages/db/db-release.json", JSON.stringify({kind:"db-toolkit",release,revision})+"\n",{flag:"wx"});' "$SOURCE_REVISION" "$RELEASE_ID" \
    && node --input-type=module -e 'await import("/db-payload/packages/db/scripts/server-db.ts"); const {seedSets}=await import("/db-payload/packages/db/src/seed-plan.ts"); if (!seedSets.length) throw Error("Missing seed definitions"); await import("/db-payload/packages/db/src/content-import.ts");'
RUN mkdir /artifact && tar -czf /artifact/db-toolkit.tar.gz -C /db-payload .

FROM scratch AS db-toolkit-artifact
COPY --from=db-toolkit-builder /artifact/ /

# Independent static payload (no application runtime or workspace dependencies).
FROM dependencies AS static-builder
ARG APP_PACKAGE
ARG APP_OUTPUT
ARG APP_ARTIFACT
ARG APP_NAME
ARG SOURCE_REVISION
ARG RELEASE_ID
RUN --network=none pnpm check && pnpm exec turbo run build --filter="$APP_PACKAGE"
RUN --network=none node scripts/prepare-static-release.mjs "$APP_OUTPUT" "$APP_NAME" "$SOURCE_REVISION" "$RELEASE_ID" /static-payload \
    && mkdir /artifact && tar -czf "/artifact/$APP_ARTIFACT" -C /static-payload .

FROM scratch AS static-artifact
COPY --from=static-builder /artifact/ /

FROM dependencies AS builder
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
