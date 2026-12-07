# syntax=docker/dockerfile:1
# Keep the Node version aligned with .nvmrc; Corepack uses packageManager.
FROM node:24.20.0-bookworm-slim AS dependencies
WORKDIR /workspace
ENV NEXT_TELEMETRY_DISABLED=1 TURBO_TELEMETRY_DISABLED=1

COPY . .
RUN corepack enable && HUSKY=0 pnpm install --frozen-lockfile
# Independent DB tool; no app build or runtime credentials.
FROM dependencies AS migration-builder
RUN --network=none pnpm check
RUN pnpm --filter @pfc/db deploy --prod --frozen-lockfile /migration-payload/packages/db
RUN rm -rf /migration-payload/packages/db/content /migration-payload/packages/db/seeds \
    && rm /migration-payload/packages/db/scripts/db.ts /migration-payload/packages/db/scripts/seed.ts /migration-payload/packages/db/scripts/content.ts \
    && find /migration-payload/packages/db/src -name '*.test.ts' -delete
ARG SOURCE_REVISION
ARG RELEASE_ID
RUN --network=none node --input-type=module -e 'import {writeFileSync} from "node:fs"; const [revision, release] = process.argv.slice(1); if (!/^[a-f0-9]{40}$/.test(revision) || !release.endsWith("_"+revision.slice(0,12))) throw Error("Invalid migration artifact identity"); writeFileSync("/migration-payload/packages/db/migration-release.json", JSON.stringify({kind:"db-migrations",release,revision})+"\n",{flag:"wx"});' "$SOURCE_REVISION" "$RELEASE_ID" \
    && node --input-type=module -e 'await import("/migration-payload/packages/db/scripts/server-db.ts");'
RUN mkdir /artifact && tar -czf /artifact/db-migrations.tar.gz -C /migration-payload .

FROM scratch AS migration-artifact
COPY --from=migration-builder /artifact/ /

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
