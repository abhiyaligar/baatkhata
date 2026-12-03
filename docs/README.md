# BaatKhata docs

Read this file first. These documents are the source of truth for the hackathon project. If a chat has no earlier context, read them in the order below and do not start from memory.

Working name: **BaatKhata**. One kirana shop. A counter agent turns a messy shopping list into a held order. A shelf agent drafts restock orders for the owner. Both share one catalogue, one stock count, and one confidence idea.

The product docs live in this folder. Application code, schema, UI, and API routes are on `main` from merged specialist PRs. Live SIE and Render credentials are still pending.

## Read in this order

1. [PRD.md](PRD.md) — what the product does and what it refuses to do.
2. [product-decisions.md](product-decisions.md) — choices already made. Do not reopen them unless the user asks.
3. [agent-pipeline.md](agent-pipeline.md) — SIE calls, match rules, stock rules, reorder rules.
4. [database-schema.md](database-schema.md) — Postgres tables.
5. [backend-architecture.md](backend-architecture.md) — server modules and request flow.
6. [api.md](api.md) — HTTP contracts.
7. [frontend-architecture.md](frontend-architecture.md) — screens and what each one shows.
8. [demo-cases.md](demo-cases.md) — the five cases the demo must pass.
9. [infrastructure.md](infrastructure.md) — Docker on Render, disk, Postgres, and where secrets are set.

## Status

| Item | State |
| --- | --- |
| Product shape and tech choices | Decided. See product-decisions.md. |
| Docs | This folder. |
| GitHub repo `abhiyaligar/infrathon` | Exists. Private. Must be public before submit. |
| Application code, schema migration, Dockerfile, UI, API | On `main` (PRs #1–#5 merged). |
| Fixtures / proof script | case-01..04 plus `expected.md`, `scripts/seed.ts`, `scripts/run-cases.ts` on the seed/scripts branch. |
| Schema migrations | `db/migrations/*.sql` applied by `scripts/migrate.mjs` on Render boot and by `npm run seed` / `npm run migrate`. See [infrastructure.md](infrastructure.md). |
| CI | GitHub Actions: `tsc --noEmit` + Vitest. Not the live SIE proof script. |
| Product embeddings | Filled by `npm run seed` after DATABASE_URL + SIE_API_KEY are available. |
| SIE account and `SIE_API_KEY` | Add in Cursor secrets / agent env. Optional `SIE_BASE_URL`. |
| Render Postgres and web service | Live in workspace Main (Ohio). Blueprint in `render.yaml` includes uploads disk + manual PR previews. See [infrastructure.md](infrastructure.md). |
| Luma registration | Not confirmed in this repo. |

## Rules for any later coding session

- Build in the order in `docs/implementation-plan.md` on this machine. That file is gitignored, so it is a local checklist and is not in the remote repo. Do not skip the proof script.
- The model that writes the reply does not choose the SKU. Matching is embeddings, pgvector, and a reranker. Stock, payment, and reorder decisions are code.
- Do not invent a customer name. Do not guess a product under the match threshold.
- Do not add a payment gateway, promotions, Supabase, Redis, a second paid LLM, Render free Postgres, or a Render free web service.
- Do not commit `.env` or real keys. `.gitignore` already ignores `.env`.
- Money is integer paise.
- Update the relevant doc in this folder when a locked decision changes.
