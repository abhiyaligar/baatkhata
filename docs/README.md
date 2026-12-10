# BaatKhata docs

Read this file first. These documents are the source of truth for the hackathon project. If a chat has no earlier context, read them in the order below and do not start from memory.

Working name: **BaatKhata**. One kirana shop. A counter agent turns a messy shopping list into a held order. A shelf agent drafts restock orders for the owner. Both share one catalogue, one stock count, and one confidence idea.

The product docs live in this folder. Application code, schema, UI, and API routes are on `main`. The project README ([../README.md](../README.md)) opens with the four required lines, the architecture diagram, and a "How to evaluate" table.

## Read in this order

1. [architecture.md](architecture.md): system diagrams, sequences, ER diagram, safety, performance, deployment.
2. [tech-stack.md](tech-stack.md): versions and why each was chosen.
3. [evaluation.md](evaluation.md): the judge script, step by step.
4. [PRD.md](PRD.md): what the product does and what it refuses to do.
5. [product-decisions.md](product-decisions.md): choices already made. Do not reopen them unless the user asks.
6. [agent-pipeline.md](agent-pipeline.md): SIE calls, match rules, stock rules, reorder rules.
7. [database-schema.md](database-schema.md): Postgres tables and migrations.
8. [backend-architecture.md](backend-architecture.md): server modules and request flow.
9. [api.md](api.md): HTTP contracts.
10. [frontend-architecture.md](frontend-architecture.md): screens and what each one shows.
11. [demo-cases.md](demo-cases.md): the five cases the demo must pass.
12. [connectors.md](connectors.md): imports and exports, Tally, Google Sheets.
13. [customer-auth.md](customer-auth.md) and [email-trust.md](email-trust.md): counter accounts, receipts and reset notices.
14. [infrastructure.md](infrastructure.md): Docker on Render, disk, Postgres, environment variables, daily brief scheduling.
15. [system-evaluation.md](system-evaluation.md) and [questions-grounded-answers.md](questions-grounded-answers.md): live Owner AI results and every question with its grounded answer.

## Status

| Item | State |
| --- | --- |
| Product shape and tech choices | Decided. See product-decisions.md. |
| Repository | `abhiyaligar/baatkhata`. Must be public before submit. Licensed MIT (`LICENSE` at the repo root). |
| Application code, Dockerfile, UI, API | On `main`. |
| Schema migrations | `db/migrations/001` to `027`, applied by `scripts/migrate.mjs` on Render boot and by `npm run seed` / `npm run migrate`. See [infrastructure.md](infrastructure.md). |
| Fixtures and proof script | `fixtures/case-01..04`, `expected.md`, `scripts/seed.ts`, `scripts/run-cases.ts` (`npm run cases`). |
| CI | GitHub Actions: `tsc --noEmit` + Vitest. Not the live SIE proof script. |
| Product embeddings | Filled by `npm run seed` and `npm run backfill:variants` with `DATABASE_URL` and `SIE_API_KEY` set. |
| Live deployment | [baatkhata.onrender.com](https://baatkhata.onrender.com) on Render (Ohio). Blueprint in `render.yaml`. |

## Rules for any later coding session

- Run `npx tsc --noEmit` and `npx vitest run` before a change is done. Keep `npm run cases` passing when matching or stock rules change.
- The model that writes the reply does not choose the SKU. Matching is embeddings, pgvector, and a reranker. Stock, payment, and reorder decisions are code.
- Do not invent a customer name. Do not guess a product under the match threshold.
- Do not add a payment gateway, promotions, Supabase, Redis, a second paid LLM, Render free Postgres, or a Render free web service.
- Do not commit `.env` or real keys. `.gitignore` already ignores `.env`.
- Money is integer paise.
- Update the relevant doc in this folder when a locked decision changes.
