# syntax=docker/dockerfile:1

ARG NODE_VERSION=22
FROM --platform=linux/amd64 node:${NODE_VERSION}-bookworm-slim AS builder

WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
# Keep these directories in the image even before the other slices add files.
# fixtures are copied onto the disk at boot; public is served by Next.
RUN mkdir -p fixtures public \
  && npm run build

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

EXPOSE 10000

# The upload disk is mounted only at runtime and is root-owned.
# Drop to nextjs after chown. Docker sets HOSTNAME to the container id;
# override it so the standalone server binds 0.0.0.0. exec leaves node as PID 1.
# Apply pending SQL migrations before serving (idempotent via schema_migrations).
CMD ["sh", "-c", "mkdir -p \"${UPLOAD_DIR:-/var/data/uploads}\" && chown nextjs:nodejs \"${UPLOAD_DIR:-/var/data/uploads}\" && if [ -n \"$DATABASE_URL\" ]; then node scripts/migrate.mjs; fi && exec setpriv --reuid=nextjs --regid=nodejs --init-groups env HOSTNAME=0.0.0.0 node server.js"]
