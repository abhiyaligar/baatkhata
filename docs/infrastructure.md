# Infrastructure

Render credits pay for the web service, its disk, and Postgres. SIE credits pay for model calls. Cursor Premium pays for the Cloud Agent. Do not add another host.

## Web service

| Setting | Value |
| --- | --- |
| Name | `baatkhata` |
| Type | Web |
| Runtime | `docker` |
| Region | Singapore |
| Plan | `0.5c-512mb` (legacy name `starter`) |
| Dockerfile | `./Dockerfile` at the repo root |
| Health check | `GET /api/health` |
| Disk | 1 GB, or the form's minimum if that is higher, mounted at `/var/data/uploads` |
| Instances | 1. A disk cannot scale horizontally. Deploys have a few seconds of downtime. |

The process listens on `0.0.0.0` and the `PORT` Render sets (often 10000). TLS ends at Render's proxy. Do not terminate TLS in the app.

Image: multi-stage, `linux/amd64`, BuildKit. The final stage runs the Next.js production server as a non-root user. `.dockerignore` excludes `.env`, `.git`, and `node_modules`. Secrets are runtime env vars, never Docker build args.

Do not use the free web plan. It cannot attach a disk and it sleeps after 15 minutes.

The disk is available only while the service is running. Copy `fixtures/` into `/var/data/uploads` on boot, not in the image build. Only files under the mount path survive a deploy.

Snapshots: Render takes one disk snapshot a day and keeps it for 7 days. Restoring a snapshot replaces the whole disk.

## Postgres

Create once. Name, user, region, and major version cannot be changed later.

| Setting | Value |
| --- | --- |
| Name | `baatkhata` |
| Region | Singapore, same workspace as the web service |
| Plan | `0.1c-256mb` (legacy name `basic-256mb`) |
| Version | PostgreSQL 16, or a newer 13+ version the dashboard offers |
| Storage | 1 GB |
| Extensions | `vector`, `pgcrypto` |

Do not use Render's free Postgres. It expires after 30 days. Finals are 20 December 2026.

Connection limit on this plan is 100. One web instance with a small pool is enough. Do not enable PgBouncer unless connections are actually exhausted. Enabling it restarts the database.

## URLs

- The web service uses the **internal** database URL. Same region, no TLS required on that private path.
- The Cloud Agent, `psql`, and `scripts/run-cases.ts` use the **external** URL with `?sslmode=require`.

Wire the internal URL in `render.yaml` with `fromDatabase` property `connectionString`. Do not paste the password into the repo.

## render.yaml shape

When the file is written, it should declare:

- The web service as above, `runtime: docker`, region Singapore, plan `0.5c-512mb`.
- `disk` name, mount path `/var/data/uploads`, `sizeGB` 1 if the schema allows it.
- Env `DATABASE_URL` from the database `connectionString`.
- Env `SIE_API_KEY` as a secret, `sync: false` so the blueprint does not overwrite a dashboard secret.
- Env `UPLOAD_DIR` = `/var/data/uploads`.
- Env `NEXT_PUBLIC_SHOP_ID` after the seed prints the shop id. This one is public.
- Env `TELEGRAM_BOT_TOKEN`, optional `TELEGRAM_WEBHOOK_SECRET`, and optional WhatsApp Cloud secrets `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_VERIFY_TOKEN` as secrets (`sync: false`). Telegram can run without WhatsApp. When enabling WhatsApp inbound on `https://<host>/api/webhooks/whatsapp`, set all three Meta values and subscribe the Meta app to `messages`.
- Env `OWNER_PIN` as a secret, `sync: false`. Unlocks `/owner` for the one seeded shop.
- Env `SESSION_SECRET` with `generateValue: true` (or a dashboard secret). Signs customer cookies (`bk_customer`).

## Dockerfile notes

- `NODE_ENV=production`.
- `next build` in the builder stage. Run `next start` with `-H 0.0.0.0 -p $PORT`, or the standalone server bound the same way.
- `exec` the node process so it receives SIGTERM.
- The runner image includes `db/migrations/`, `scripts/migrate.mjs`, and an explicit `pg` dependency tree (not only Next standalone tracing). On every boot, if `DATABASE_URL` is set, the entrypoint runs migrations before starting the server.
- Migrate uses `connectionTimeoutMillis` (15s) and logs the DB host before connecting. If migrate fails, the entrypoint still starts `server.js` bound to `0.0.0.0:$PORT` so health checks are not stuck with no listener.

## Schema migrations

SQL files live in `db/migrations/` and are named so lexical order is apply order (`001_init.sql`, `002_owner_ops.sql`, …).

`scripts/migrate.mjs` (also `npm run migrate`) applies any file not yet recorded in `schema_migrations`. It needs `DATABASE_URL` only — no SIE key. Use the **external** URL with `sslmode=require` from a laptop or Cloud Agent; the web service uses the **internal** URL on boot.

| When | How |
| --- | --- |
| Render deploy / restart | Docker `CMD` runs `node scripts/migrate.mjs` when `DATABASE_URL` is set, then starts the server. |
| Local seed | `npm run seed` calls the same migrator before SQL seed + SIE embed. |
| Migrate without embed | `npm run migrate` or `npx tsx scripts/seed.ts --migrate-only`. |

Do not paste connection strings or keys into the repo. Set `DATABASE_URL` and `SIE_API_KEY` in the environment (Render dashboard secrets, Cursor secrets, or a local `.env` that stays gitignored).

Databases that already had `001_init.sql` applied before tracking existed are bootstrapped: `001_init.sql` is recorded without re-running when `products` already exists. Later files still apply normally.

## CI

GitHub Actions (`.github/workflows/ci.yml`) runs on pushes to `main` and on pull requests:

1. `npm ci`
2. `npm run typecheck` (`tsc --noEmit`)
3. `npm test` (Vitest unit tests; no live database or SIE)

`npm run cases` is **not** in CI. It needs a seeded Postgres and a live `SIE_API_KEY`. Run it locally or against Render after seed.

## What is not provisioned yet

No Render services exist for this project at the time of these docs. Create them after the app builds in the Cloud Agent VM. The local checklist for that step is `docs/implementation-plan.md`, which is not committed.
