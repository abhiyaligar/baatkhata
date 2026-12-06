# Tech stack

Versions are the ranges declared in `package.json`. The lock file pins exact versions.

| Layer | Choice | Version | Why |
| --- | --- | --- | --- |
| Runtime | Node.js | 22 or newer (Docker `node:22-bookworm-slim`) | Required by the SIE SDK. Long-term support, runs the standalone Next server. |
| Language | TypeScript | ^7.0.2 | Typed order, ledger and tool shapes. `npm run typecheck` gates CI. |
| Framework | Next.js (App Router) | ^16.4.6 | Pages and the HTTP API in one process, so one deployable. Route handlers are the API. |
| UI | React | ^19.3.1 | Counter chat and owner desk. |
| Styling | Tailwind CSS | ^4.3.5 | Utility styles with the `@tailwindcss/postcss` plugin. |
| Components | `@base-ui/react`, shadcn, `lucide-react`, `class-variance-authority` | ^1.9.0, ^4.23.1, ^1.86.0, ^0.7.1 | Accessible primitives and icons, no custom design system to maintain. |
| Database | PostgreSQL with pgvector | 16 or newer (Render runs 18) | One store for orders, ledgers and product vectors. No separate vector service. |
| Driver | `pg` | ^8.23.1 | Plain SQL, parameterized queries, explicit transactions. |
| Migrations | SQL files in `db/migrations`, `scripts/migrate.mjs` | 28 files | Lexical order, tracked in `schema_migrations`, run on boot. |
| AI | `@superlinked/sie-sdk` | ^0.11.6 | Official client for SIE Serverless. Wrapped in `lib/sie.ts`. |
| Owner bot | Telegram Bot API (`@baatkhataownerbot`), plain `fetch` | n/a | Owner AI from Telegram behind the owner password. Separate token and mandatory webhook secret, no new dependency, same SIE models. |
| Spreadsheets | `exceljs` | ^4.4.0 | xlsx and csv import and export for the connectors. |
| Tests | Vitest | ^5.1.2 | Fast unit tests. All tests run offline. |
| Test database | `@electric-sql/pglite` with `@electric-sql/pglite-pgvector` | ^0.6.1, ^0.1.1 | A real Postgres with pgvector in memory, so SQL and transactions are tested without a server. |
| Tooling | `tsx`, `esbuild` (via `build:backfill`), `playwright`, `sharp` | ^4.21.0, n/a, ^1.65.2, ^0.35.6 | Scripts, the backfill bundle, smoke checks and icon generation. |
| Hosting | Render (Docker web service, Render Postgres) | Plan `0.5c-512mb` | Paid plan has no idle sleep, so the uploads disk stays mounted. One Blueprint file. |
| CI | GitHub Actions | Node 22 | Typecheck and unit tests on every pull request and on `main`. |

## SIE models

| Role | Model id | Why |
| --- | --- | --- |
| Chat | `google/gemma-4-31B-it:h100-96k-hires-out8k-no-spec` | Strict `json_schema` and the best Indic-script extraction among the serverless chat models checked. The non-thinking profile keeps replies fast. |
| Chat fallback | `Qwen/Qwen3.5-4B` | Small and known to work, used when the primary is missing, failing or slow. |
| Voice | `openai/whisper-large-v3-turbo` | The only Whisper served on Serverless. Large-v3 is tried only if `SIE_WHISPER_MODELS` names it. |
| OCR | `zai-org/GLM-OCR` | Reads photographed lists into text. |
| Embed | `BAAI/bge-m3` | Multilingual dense vectors, 1024 dimensions. |
| Rerank | `Qwen/Qwen3-Reranker-0.6B` | Fast. The 4B model is the quality upgrade. |
| Guard | `Qwen/Qwen3Guard-Gen-4B` | Checks each counter reply. |
| Translate | `google/madlad400-3b-mt`, then `tencent/Hy-MT2-1.8B` | Native-script product aliases. |

Rejected options and the reasons are in [agent-pipeline.md](agent-pipeline.md). No Sarvam or AI4Bharat model is served on SIE.

## Choices worth knowing

- **Postgres plus pgvector, not a vector database.** Stock, orders and vectors change in the same transaction, and a restock or sale never leaves the index out of date.
- **Code decides, models read.** Matching thresholds, stock, credit and reorder rules are pure functions in `lib/rules`. The chat model extracts and classifies. It never picks a SKU and never moves stock or money.
- **Rules before models.** Rule parsing, alias match and a tier-1 Owner AI fast path avoid model calls when the answer is already certain. This is cheaper and faster, and it cuts the chance of a wrong number.
- **Integer paise everywhere.** No floating point money.
- **No payment gateway, Redis, Supabase or second LLM provider.** The scope is one shop, one host and SIE only.
