# Infrastructure

Render pays for the web service, its disk, and Postgres. SIE credits pay for model calls. Do not add another host. For the whole system see [architecture.md](architecture.md).

## Web service

| Setting | Value |
| --- | --- |
| Name | `baatkhata` |
| Type | Web |
| Runtime | `docker` |
| Region | Ohio (live Blueprint; keep web + Postgres in the same region) |
| Plan | `0.5c-512mb` (legacy name `starter`) |
| Dockerfile | `./Dockerfile` at the repo root |
| Entrypoint | `scripts/docker-boot.sh` |
| Health check | `GET /api/health` (also probes upload disk writability) |
| Disk | 1 GB mounted at `/var/data/uploads` |
| Instances | 1. A disk cannot scale horizontally. Deploys stop-then-start (a few seconds of downtime). |
| Shutdown grace | `maxShutdownDelaySeconds: 60` |

The process listens on `0.0.0.0` and the `PORT` Render sets (often 10000). TLS ends at Render's proxy. Do not terminate TLS in the app.

Image: multi-stage, `linux/amd64`, BuildKit. The final stage runs the Next.js production server as a non-root user. `.dockerignore` excludes `.env`, `.git`, and `node_modules`. Secrets are runtime env vars, never Docker build args.

**Do not use the free web plan.** It cannot attach a disk and it sleeps after 15 minutes of inactivity (cold start on the next request). The paid `0.5c-512mb` plan stays up, so the uploads mount stays available between requests. No keep-alive cron is required for spin-down mitigation on this plan.

### Uploads disk (hardened)

- Mount path `/var/data/uploads` with env `UPLOAD_DIR` set to the same path.
- Boot (`docker-boot.sh`): create `voice/` and `image/`, `chown` to `nextjs`, write-probe as `nextjs`, fail the container if the mount is not writable.
- Runtime: `ensureUploadDir()` creates those dirs and probes writability; `/api/health` returns **503** if the probe fails so Render will not mark a broken disk deploy live.
- Saves use a temp file beside the final path, then `rename`, so a crash mid-write does not leave a truncated final object.
- Copy `fixtures/` into `UPLOAD_DIR` on first use when missing. The disk is not mounted during `docker build`.
- Only files under the mount path survive a deploy. The rest of the container filesystem is ephemeral.

Snapshots: Render takes one disk snapshot a day and keeps it for 7 days. Restoring a snapshot replaces the whole disk and discards later writes. Use snapshots for disaster recovery of uploads, not as a substitute for Postgres backups.

## Cold start and deploy readiness

| Cause | Mitigation in this repo |
| --- | --- |
| Free-plan idle spin-down | Stay on paid `0.5c-512mb` (declared in `render.yaml`). |
| Slow first SIE call after idle model | `lib/sie.ts` retries cold-start style failures on the happy path. |
| Boot hung on migrate with no listener | `migrate.mjs` uses `connectionTimeoutMillis`; boot still starts `server.js` if migrate fails. |
| Disk missing / not writable | Boot write-probe exits non-zero; health returns 503. |
| Disk redeploy downtime | Expected: single instance, stop-then-start. 60s SIGTERM grace. Keep health cheap (no SIE/DB). |

## Postgres

Create once. Name, user, region, and major version cannot be changed later.

| Setting | Value |
| --- | --- |
| Name | `baatkhata` |
| Region | Ohio, same workspace as the web service |
| Plan | `0.1c-256mb` (legacy name `basic-256mb`) |
| Version | PostgreSQL 18 (Blueprint); older docs may still say 16 |
| Storage | 5 GB on the live service |
| Extensions | `vector`, `pgcrypto` |

Do not use Render's free Postgres. It expires after 30 days. Finals are 20 December 2026.

Connection limit on this plan is 100. One web instance with a small pool is enough. Do not enable PgBouncer unless connections are actually exhausted. Enabling it restarts the database.

## URLs

- The web service uses the **internal** database URL. Same region, no TLS required on that private path.
- The Cloud Agent, `psql`, and `scripts/run-cases.ts` use the **external** URL with `?sslmode=require`.

Wire the internal URL in `render.yaml` with `fromDatabase` property `connectionString`. Do not paste the password into the repo.

## Preview / staging path (PR previews)

There is no separate always-on staging service. Safer language/SKU experiments use **manual Blueprint preview environments**.

`render.yaml` sets:

```yaml
previews:
  generation: manual
  expireAfterDays: 3
```

How to use:

1. Open a PR against the Blueprint-linked branch (`main`).
2. Put **`[render preview]`** in the **PR title** (not only the commit message).
3. Render creates a temporary copy of the Blueprint (web + Postgres). Preview web plan stays `0.5c-512mb` with its own 1 GB uploads disk; preview Postgres uses `previewPlan: 0.1c-256mb` and `previewDiskSizeGB: 1`.
4. Set secrets that use `sync: false` on the preview service in the Dashboard (or attach a shared env group). Preview stacks do **not** inherit those values automatically. Required for a useful preview: `SIE_API_KEY`, and any of `OWNER_PIN`, bot tokens, `NEXT_PUBLIC_SHOP_ID` you intend to exercise.
5. Seed the preview database after first deploy (`npm run seed` against the preview external URL, or a one-off shell) before judging language/SKU behaviour.
6. Remove `[render preview]` from the title, close the PR, or wait for `expireAfterDays: 3` of inactivity to tear the stack down.

Skip strings such as `[skip preview]` only matter when generation is `automatic`. Do not set a hard-coded production `branch` on the web service if you rely on previews tracking the PR head.

Do **not** point production Telegram/WhatsApp webhooks at a preview URL. Use the production service URL for live bots.

## render.yaml shape

When the file is written, it should declare:

- Top-level `previews.generation: manual` and a short `expireAfterDays`.
- The web service as above, `runtime: docker`, region Ohio, plan `0.5c-512mb`, `numInstances: 1`, `maxShutdownDelaySeconds: 60`.
- Service `previews.plan` / `previews.numInstances` for cheaper, single-instance preview copies.
- `disk` name, mount path `/var/data/uploads`, `sizeGB` 1 if the schema allows it.
- Env `DATABASE_URL` from the database `connectionString`.
- Env `SIE_API_KEY` as a secret, `sync: false` so the blueprint does not overwrite a dashboard secret.
- Env `UPLOAD_DIR` = `/var/data/uploads`.
- Env `NEXT_PUBLIC_SHOP_ID` after the seed prints the shop id. This one is public.
- Env `TELEGRAM_USER_BOT_TOKEN` (legacy `TELEGRAM_BOT_TOKEN`), optional `TELEGRAM_USER_WEBHOOK_SECRET` (legacy `TELEGRAM_WEBHOOK_SECRET`), and optional WhatsApp Cloud secrets `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET` as secrets (`sync: false`). The WhatsApp values can instead be saved in the owner dashboard (Health, Channels, WhatsApp card). Telegram soft-fails when its token is missing (Counter still works). Point production Telegram at `https://baatkhata.onrender.com/api/webhooks/telegram`. WhatsApp stays optional; when enabling WhatsApp inbound on `https://baatkhata.onrender.com/api/webhooks/whatsapp`, set the token, phone number id and verify token (plus the app secret for the signature check) and subscribe the Meta app to `messages`.
- Env `TELEGRAM_OWNER_BOT_TOKEN` and `TELEGRAM_OWNER_WEBHOOK_SECRET` as secrets (`sync: false`) for Owner AI on Telegram. Point that bot at `https://baatkhata.onrender.com/api/webhooks/telegram-owner`. The secret is mandatory for this route. Steps are in [api.md](api.md).
- Env `OWNER_PIN` as a secret, `sync: false`. Unlocks `/owner` for the one seeded shop.
- Env `SESSION_SECRET` with `generateValue: true` (or a dashboard secret). Signs customer cookies (`bk_customer`).
- Optional email trust (`MAIL_FROM`, `RESEND_API_KEY` or `SENDGRID_API_KEY`) as secrets (`sync: false`). Soft-fail when unset — see [email-trust.md](email-trust.md).
- Resend sender (config only, no code change): `onboarding@resend.dev` reaches only your Resend account inbox. To email real customers and vendors, add and verify a domain in Resend (add the SPF and DKIM DNS records it shows, wait for "Verified"), then set `MAIL_FROM` to an address on that domain, for example `BaatKhata <orders@mail.example.com>`, and keep `RESEND_API_KEY` as a secret. Until then the owner desk shows the Resend onboarding gap.
- Owner PIN: `OWNER_PIN` stays the first PIN and the session signing secret. After the owner changes the PIN in Settings, only the hashed PIN stored on the shop (`shops.owner_pin_hash`) is accepted at login. To recover, clear that column in the database.
- Database `previewPlan` and `previewDiskSizeGB` for short-lived experiment databases.

## Dockerfile notes

- `NODE_ENV=production`.
- `next build` in the builder stage. Run via `scripts/docker-boot.sh` → `HOSTNAME=0.0.0.0 node server.js`.
- `exec` the node process so it receives SIGTERM.
- The runner image includes `db/migrations/`, `scripts/migrate.mjs`, `scripts/docker-boot.sh`, and an explicit `pg` dependency tree (not only Next standalone tracing). On every boot, if `DATABASE_URL` is set, the entrypoint runs migrations before starting the server.
- Migrate uses `connectionTimeoutMillis` (15s) and logs the DB host before connecting. If migrate fails, the entrypoint still starts `server.js` bound to `0.0.0.0:$PORT` so health checks are not stuck with no listener.
- Boot fails closed if `UPLOAD_DIR` is not writable by `nextjs`.

## Environment variables

Set these as Render secrets (`sync: false` in `render.yaml`) or in a local `.env`. Never commit values. [.env.example](../.env.example) lists them with comments.

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Postgres. Render injects the internal URL. Scripts use the external URL with `sslmode=require`. |
| `SIE_API_KEY`, `SIE_BASE_URL` | SIE Serverless key and optional base URL override. |
| `SIE_WARM_UP` | `0` turns off the boot warm-up of chat, embed, rerank and guard. |
| `SIE_WARM_UP_MEDIA` | `1` also warms Whisper and OCR. |
| `SIE_KEEP_WARM_MINUTES` | Repeats a smaller warm-up every N minutes. Off by default. `render.yaml` sets 10 in production, about 144 tiny billable runs a day. |
| `SIE_WHISPER_MODELS` | Comma separated Whisper ids to try. Default is turbo only. |
| `OWNER_PIN` | Locks `/owner` and owner APIs. |
| `SESSION_SECRET` | Signs customer and owner session cookies. Render generates it. |
| `NEXT_PUBLIC_SHOP_ID` | The seeded shop id. |
| `NEXT_PUBLIC_SITE_URL` | Public origin for OG and Twitter image URLs. Baked in at build time. Falls back to `RENDER_EXTERNAL_URL`, then the production URL. |
| `UPLOAD_DIR` | Uploads mount, `/var/data/uploads` on Render. |
| `TRUSTED_PROXY_HOPS` | Number of proxies that append to `X-Forwarded-For` (Render is 1). Used for rate-limit keys. |
| `CRON_SECRET` | Bearer secret for `POST /api/cron/daily-summary`. |
| `DAILY_BRIEF_SCHEDULER` | `0` turns off the built-in daily brief scheduler. |
| `MAIL_FROM` or `EMAIL_FROM`, `RESEND_API_KEY` or `SENDGRID_API_KEY` | Optional mail. Soft-fail when unset. |
| `TELEGRAM_USER_BOT_TOKEN`, `TELEGRAM_USER_WEBHOOK_SECRET` | Optional customer Telegram bot. Legacy `TELEGRAM_BOT_TOKEN` and `TELEGRAM_WEBHOOK_SECRET` still work. Values saved from the owner dashboard win over env. They are stored AES-256-GCM encrypted with a key derived from `SESSION_SECRET`, so keep `SESSION_SECRET` stable: changing it makes saved values unreadable and the env values apply again. |
| `TELEGRAM_OWNER_BOT_TOKEN`, `TELEGRAM_OWNER_WEBHOOK_SECRET` | Optional owner bot (`@baatkhataownerbot`). Both are needed: the route answers 503 without the token and 403 without the matching secret. |
| `OWNER_TELEGRAM_CHAT_IDS` | Optional comma separated Telegram chat ids allowed to try the owner password. Unset means any chat may try. |
| `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET` | Optional WhatsApp Cloud API (or saved in the owner dashboard). The app secret turns on the webhook signature check. |
| `GOOGLE_SERVICE_ACCOUNT_JSON`, `GOOGLE_SHEETS_SPREADSHEET_ID` | Optional Google Sheets connector. See [connectors.md](connectors.md). |

## Schema migrations

SQL files live in `db/migrations/` and are named so lexical order is apply order (`001_init.sql`, `002_owner_ops.sql`, …).

`scripts/migrate.mjs` (also `npm run migrate`) applies any file not yet recorded in `schema_migrations`. It needs `DATABASE_URL` only — no SIE key. Use the **external** URL with `sslmode=require` from a laptop or Cloud Agent; the web service uses the **internal** URL on boot.

| When | How |
| --- | --- |
| Render deploy / restart | Docker `CMD` runs `node scripts/migrate.mjs` when `DATABASE_URL` is set, then starts the server. |
| Local seed | `npm run seed` calls the same migrator before SQL seed + SIE embed. |
| Migrate without embed | `npm run migrate` or `npx tsx scripts/seed.ts --migrate-only`. |

Do not paste connection strings or keys into the repo. Set `DATABASE_URL` and `SIE_API_KEY` in the environment (Render dashboard secrets, or a local `.env` that stays gitignored).

Databases that already had `001_init.sql` applied before tracking existed are bootstrapped: `001_init.sql` is recorded without re-running when `products` already exists. Later files still apply normally.

## Daily owner brief (scheduling)

The owner's daily brief is one message: yesterday's sales (orders, units, value, paid vs held vs credit), margin where cost is set and how many SKUs lack a cost price, out of stock and low stock, reorder drafts and purchase orders waiting, orders waiting for payment, udhaar to collect (total, over 30 days, top 3), vendor dues (total, overdue, due in 3 days) and phrases we could not match. The numbers come from the database, with no model call. Empty sections are left out. The text is rendered from per-language templates in the owner's saved language (`lib/daily-brief-templates.ts`; every non-English table is marked NEEDS NATIVE-SPEAKER REVIEW).

**Built-in scheduler (default).** The web process starts `lib/daily-brief-scheduler.ts` from `instrumentation.ts`. It ticks once a minute (unref'd timer, never started in tests or `next build`, off when `DATABASE_URL` is unset or `DAILY_BRIEF_SCHEDULER=0`). When the Asia/Kolkata clock reaches the shop's send time (default 08:00) it sends once per shop per India day. The day is claimed first with an insert into `shop_daily_brief_log` (primary key `shop_id, brief_day`), so restarts and several instances send at most once. A failed send is retried by a later tick, at least 5 minutes apart, up to 3 attempts a day. A row stuck in `sending` after a crash is not retried, so the owner never gets a duplicate. A shop with no channel gets one `no_channel` row and no message; once a channel is saved the next tick sends.

The render free plan sleeps when idle, so the in-process timer only fires while the service is awake. Keep the service awake (keep-warm or a paid plan), or use the cron route below.

**What the owner configures** in Owner > Channels: the channel and Telegram chat id (or owner phone for WhatsApp), then the Daily brief card: on or off, send time, and Preview brief (shows the text and sends nothing). Without a channel the card shows "No Telegram chat is set up for this shop".

**Cron route (alternative).** `POST /api/cron/daily-summary` still works and sends the same brief on demand. Auth is in the route: `Authorization: Bearer $CRON_SECRET`, or a signed-in owner session. With `CRON_SECRET` unset, only the owner session works. Body is optional JSON `{"shop_id": "<uuid>"}`; it defaults to `NEXT_PUBLIC_SHOP_ID`. The cron route does not write the daily log, so use it instead of the built-in scheduler (set the shop's brief off, or `DAILY_BRIEF_SCHEDULER=0`), not alongside it, or the owner gets two briefs.

```
curl -fsS -X POST "$APP_URL/api/cron/daily-summary" -H "Authorization: Bearer $CRON_SECRET"
```

## CI

GitHub Actions (`.github/workflows/ci.yml`) runs on pushes to `main` and on pull requests:

1. `npm ci`
2. `npm run typecheck` (`tsc --noEmit`)
3. `npm test` (Vitest unit tests; no live database or SIE)

`npm run cases` is **not** in CI. It needs a seeded Postgres and a live `SIE_API_KEY`. Run it locally or against Render after seed.

## Live services

Production web: `https://baatkhata.onrender.com` (health: `/api/health`). Create or sync further services from the Blueprint in workspace **Main** after changing `render.yaml`.
