# syntax=docker/dockerfile:1

ARG NODE_VERSION=22
FROM --platform=linux/amd64 node:${NODE_VERSION}-bookworm-slim AS builder

WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
# Render passes service env vars as build args only when declared here. The site URL is
# baked into prerendered OG/Twitter tags at build time.
ARG NEXT_PUBLIC_SITE_URL
ARG RENDER_EXTERNAL_URL
ENV NEXT_PUBLIC_SITE_URL=${NEXT_PUBLIC_SITE_URL}
ENV RENDER_EXTERNAL_URL=${RENDER_EXTERNAL_URL}
# Keep these directories in the image even before the other slices add files.
# fixtures are copied onto the disk at boot; public is served by Next.
RUN mkdir -p fixtures public \
  && npm run build \
  && npm run build:backfill

FROM --platform=linux/amd64 node:${NODE_VERSION}-bookworm-slim AS runner

WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV UPLOAD_DIR=/var/data/uploads
ENV PORT=10000

RUN apt-get update \
  && apt-get install -y --no-install-recommends util-linux \
  && rm -rf /var/lib/apt/lists/* \
  && groupadd --system --gid 1001 nodejs \
  && useradd --system --uid 1001 --gid nodejs --no-create-home --home-dir /app nextjs

COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/fixtures ./fixtures
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
# Migrations run on every boot when DATABASE_URL is set (schema_migrations tracks applied files).
COPY --from=builder --chown=nextjs:nodejs /app/db/migrations ./db/migrations
COPY --from=builder --chown=nextjs:nodejs /app/scripts/migrate.mjs ./scripts/migrate.mjs
# `npm run backfill:variants` (Render shell): a self-contained bundle built above, so the runner needs no tsx.
# It imports only `pg`, copied below. package.json is copied explicitly rather than relying on standalone.
COPY --from=builder --chown=nextjs:nodejs /app/package.json ./package.json
COPY --from=builder --chown=nextjs:nodejs /app/dist/backfill-script-variants.mjs ./dist/backfill-script-variants.mjs
COPY --from=builder --chown=nextjs:nodejs /app/scripts/backfill-variants.mjs ./scripts/backfill-variants.mjs
COPY --from=builder --chmod=755 /app/scripts/docker-boot.sh ./scripts/docker-boot.sh
# migrate.mjs imports `pg`. Standalone tracing usually includes it via lib/db, but copy the
# full pg tree explicitly so boot migrate never fails with ERR_MODULE_NOT_FOUND.
COPY --from=builder --chown=nextjs:nodejs \
  /app/node_modules/pg \
  /app/node_modules/pg-cloudflare \
  /app/node_modules/pg-connection-string \
  /app/node_modules/pg-int8 \
  /app/node_modules/pg-pool \
  /app/node_modules/pg-protocol \
  /app/node_modules/pg-types \
  /app/node_modules/pgpass \
  /app/node_modules/postgres-array \
  /app/node_modules/postgres-bytea \
  /app/node_modules/postgres-date \
  /app/node_modules/postgres-interval \
  /app/node_modules/split2 \
  /app/node_modules/xtend \
  ./node_modules/

EXPOSE 10000

# The upload disk is mounted only at runtime and is root-owned.
# docker-boot.sh creates voice/image dirs, proves nextjs can write, migrates, then
# execs the standalone server as nextjs on 0.0.0.0:$PORT (migrate failure still starts).
CMD ["./scripts/docker-boot.sh"]
