# BaatKhata

Kirana counter + shelf agent demo for Infer-a-Thon. Product docs: [docs/README.md](docs/README.md).

## Local checks

```bash
npm ci
npm run typecheck   # tsc --noEmit
npm test            # Vitest unit tests (no live DB / SIE)
```

GitHub Actions runs the same typecheck + unit tests on every PR and on `main`.

## Database

Set `DATABASE_URL` (and `SIE_API_KEY` when embedding) from the environment. Never commit secrets; `.env` is gitignored.

```bash
npm run migrate                          # apply db/migrations/*.sql
npm run seed                             # migrate + SQL seed + SIE embeddings
npx tsx scripts/seed.ts --migrate-only   # migrate only, no SIE
npm run cases                            # live proof script (needs seeded DB + SIE)
```

On Render, the Docker entrypoint runs `scripts/migrate.mjs` whenever `DATABASE_URL` is set, then starts the server. Details: [docs/infrastructure.md](docs/infrastructure.md).
