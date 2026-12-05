# BaatKhata

Kirana counter + shelf agent demo for Infer-a-Thon. Product docs: [docs/README.md](docs/README.md).

## Local checks

```bash
npm ci
npm run typecheck   # tsc --noEmit
npm test            # Vitest unit tests (no live DB / SIE)
```

Set `NEXT_PUBLIC_SITE_URL` to the deployed origin so OG/Twitter image URLs are absolute (falls back to `RENDER_EXTERNAL_URL`, then `https://baatkhata.onrender.com` in production builds, `http://localhost:3000` in dev). It is baked in at build time, so the Dockerfile declares it as a build arg.

GitHub Actions runs the same typecheck + unit tests on every PR and on `main`.

## Database

SIE is called through the official [`@superlinked/sie-sdk`](https://www.npmjs.com/package/@superlinked/sie-sdk) (Node 22 or newer), wrapped in `lib/sie.ts`. Set `DATABASE_URL` (and `SIE_API_KEY` when embedding) from the environment. `npm run doctor:sie` checks that the configured models are served; add `-- --warm` to pre-load them. Never commit secrets; `.env` is gitignored.

```bash
npm run migrate                          # apply db/migrations/*.sql
npm run seed                             # migrate + SQL seed + SIE embeddings
npx tsx scripts/seed.ts --migrate-only   # migrate only, no SIE
npm run cases                            # live proof script (needs seeded DB + SIE)
```

On Render, the Docker entrypoint runs `scripts/migrate.mjs` whenever `DATABASE_URL` is set, then starts the server. Details: [docs/infrastructure.md](docs/infrastructure.md).

## Auth

- Counter customers: email + password, cookie `bk_customer`. Set `SESSION_SECRET`. See [docs/customer-auth.md](docs/customer-auth.md).
- Optional email receipts / password-reset notices: `MAIL_FROM` + `RESEND_API_KEY` (or SendGrid). Soft-fail if unset. See [docs/email-trust.md](docs/email-trust.md).
- Owner desk: `OWNER_PIN`, cookie `bk_owner`.
