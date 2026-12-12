- **Workflow:** A kirana (neighbourhood grocery) owner takes orders over chat, voice notes and photos of handwritten lists, in Hinglish, Kanglish, Kannada, Tamil, Telugu and Malayalam. Today the owner reads each message, finds the item on the shelf, works out stock and price in their head, and writes credit (udhaar) in a notebook.
- **Input:** Customer text, voice notes (Whisper) and photos of handwritten chits (GLM-OCR) in the counter chat, Telegram or WhatsApp. The owner sends text, voice and product photos to the Owner AI, and can import spreadsheets and Khatabook or OkCredit exports.
- **Action:** The agent extracts typed order lines, matches messy names to the catalogue with a confidence score, checks stock, replies in the customer's language, and holds the order. It asks instead of guessing when a match is unclear. The Owner AI answers shop questions from live data, drafts restock orders, and changes prices, stock and vendors only after the owner confirms.
- **Proof:** `npm run cases` replays the five demo cases against a seeded database and live SIE. The offline Vitest suite run in a PGlite database with SIE mocked. Every reply number is copied from code or a tool result and re-checked after the model writes. Judges can follow the click-by-click script in [docs/evaluation.md](docs/evaluation.md).

Superlinked has permission to republish this project as an example.

# BaatKhata

A counter agent and a shelf agent for one kirana shop, built for Infer-a-Thon Track 1 (Agentic Businesses in India) on Superlinked SIE. Customers order in their own language. The owner runs the shop from one desk with an AI assistant that answers from live data and never changes money, stock or prices without a confirm step.

**Live demo:** [baatkhata.onrender.com](https://baatkhata.onrender.com). Customer counter at `/counter` (sign up with an email and password). Owner desk at `/owner`. No PIN is needed to try the demo: the desk is open on the demo deployment.

## Key features

- **Counter agent.** Text, voice and photo orders in 11 chat languages (English, Hindi, Hinglish, Kannada, Kanglish, Tamil, Tanglish, Telugu, Telgish, Malayalam, Malayalish). Reply in the customer's language.
- **Matching with confidence.** Aliases, transliteration, `BAAI/bge-m3` plus pgvector, then a reranker. Accept, ask which one, or say no match, using fixed thresholds.
- **Stock and credit rules in code.** Accept, part-fill or hold. The model never picks a SKU and never moves stock or money.
- **Customer questions.** "maggi hai kya?", "mera order kahan hai?" are answered from SELECT-only code, with an optional one-tap add to the cart.
- **Guard on replies.** `Qwen/Qwen3Guard-Gen-4B` checks the reply before it counts as sent, and a code check confirms quantities and totals.
- **Shelf agent.** Days of cover, reorder drafts, optional capped auto-create, vendor purchase-order drafts by Telegram or email.
- **Owner AI.** Instant answers for common read-only questions (no model call), Gemma tool calling for the rest, confirm-then-act for every write, undo for catalogue changes.
- **Udhaar and vendor payables.** Append-only ledgers, reminders, imports from Khatabook and OkCredit exports, Tally and Google Sheets exports.
- **Daily brief.** One scheduled message with yesterday's numbers, written from the database with no model.

## Architecture

```mermaid
flowchart LR
  subgraph Clients
    C[Counter /counter]
    O[Owner desk /owner]
    B[Telegram and WhatsApp]
  end
  subgraph App[Next.js app on Render]
    API[Route handlers /api]
    AG[Counter agent lib/agent]
    OA[Owner AI lib/owner-assistant]
    RU[Rules: stock reorder autonomy]
  end
  PG[(Postgres plus pgvector)]
  SIE[SIE Serverless via sie-sdk]
  C --> API
  O --> API
  B --> API
  API --> AG
  API --> OA
  AG --> RU
  OA --> RU
  AG --> SIE
  OA --> SIE
  AG --> PG
  OA --> PG
  RU --> PG
```

More diagrams (sequences, tables, safety): [docs/architecture.md](docs/architecture.md).

## Tech stack

| Layer | Choice |
| --- | --- |
| App | Next.js 16 (App Router), React 19, TypeScript 7, Tailwind CSS 4 |
| Data | PostgreSQL with pgvector, `pg` driver, plain SQL migrations |
| AI | `@superlinked/sie-sdk` 0.11 against SIE Serverless |
| Tests | Vitest 5, PGlite with pgvector for offline database tests |
| Hosting | Docker on Render, 1 GB uploads disk, migrations on boot |

Versions and reasons: [docs/tech-stack.md](docs/tech-stack.md).

## How SIE is used

All calls go through the official SDK, wrapped in `lib/sie.ts`. Model ids live in one file, `lib/config/models.ts`.

| Role | Model id | Used for |
| --- | --- | --- |
| Chat (primary) | `google/gemma-4-31B-it:h100-96k-hires-out8k-no-spec` | Strict JSON line extraction, question classification, Owner AI tool calling, photo fallback when OCR is empty |
| Chat (fallback) | `Qwen/Qwen3.5-4B` | Used when the primary is missing, erroring or too slow |
| Voice | `openai/whisper-large-v3-turbo` (default chain); `openai/whisper-large-v3` if `SIE_WHISPER_MODELS` lists it | Voice notes to text |
| OCR | `zai-org/GLM-OCR` | Photos of handwritten or printed lists |
| Embed | `BAAI/bge-m3` | Product name and alias vectors, customer phrase vectors |
| Rerank | `Qwen/Qwen3-Reranker-0.6B` | Scores the top 8 pgvector candidates |
| Guard | `Qwen/Qwen3Guard-Gen-4B` | Checks each counter reply before it is sent |
| Translate | `google/madlad400-3b-mt`, then `tencent/Hy-MT2-1.8B` | Writes each product name in Hindi, Kannada, Tamil, Telugu and Malayalam script as search aliases |

Details, thresholds and rejected models: [docs/agent-pipeline.md](docs/agent-pipeline.md).

## Quick start

Needs Node 22 or newer and a Postgres with the `vector` extension. Copy [.env.example](.env.example) to `.env` and fill in the values. Never commit `.env`.

| Variable | Needed for |
| --- | --- |
| `DATABASE_URL` | Everything that touches data |
| `SIE_API_KEY`, optional `SIE_BASE_URL` | Live SIE calls and embedding the catalogue |
| `OWNER_PIN` | Locks `/owner` and owner APIs when set |
| `SESSION_SECRET` | Counter customer sessions |
| `NEXT_PUBLIC_SHOP_ID` | The seeded shop id |
| `MAIL_FROM` plus `RESEND_API_KEY` or `SENDGRID_API_KEY` | Optional receipts and vendor mail |
| `TELEGRAM_USER_BOT_TOKEN`, `TELEGRAM_USER_WEBHOOK_SECRET` | Optional customer Telegram bot. Legacy names `TELEGRAM_BOT_TOKEN` and `TELEGRAM_WEBHOOK_SECRET` still work when these are unset. Values saved in the owner dashboard (Channels) take priority over both. Dashboard values are stored AES-256-GCM encrypted with a key derived from `TELEGRAM_CONFIG_KEY` when set, else `SESSION_SECRET`. Set `TELEGRAM_CONFIG_KEY` before saving so rotating `SESSION_SECRET` does not orphan saved values. If saved values cannot be read the dashboard says so, the customer webhook rejects requests, and the owner bot admits no chat until they are re-entered or the database recovers. Other server instances can use an old value for up to 30 seconds after a save. After changing a token or secret press Connect webhook |
| `WHATSAPP_*` | Optional live WhatsApp customer bot |
| `TELEGRAM_OWNER_BOT_TOKEN`, `TELEGRAM_OWNER_WEBHOOK_SECRET` | Optional Owner AI on Telegram (`@baatkhataownerbot`). Setup in [docs/api.md](docs/api.md#post-apiwebhookstelegram-owner) |
| `OWNER_TELEGRAM_CHAT_IDS` | Optional comma separated Telegram chat ids allowed to try the owner bot password. Unset means any chat may try |
| `SIE_WARM_UP`, `SIE_KEEP_WARM_MINUTES` | Model warm-up and keep-warm |
| `CRON_SECRET`, `DAILY_BRIEF_SCHEDULER` | Daily brief via cron or the built-in scheduler |

```bash
npm ci
npm run migrate        # apply db/migrations/*.sql
npm run seed           # migrate, SQL seed, SIE embeddings (needs SIE_API_KEY)
npm run dev            # http://localhost:3000
npm run typecheck      # tsc --noEmit
npm test               # Vitest, no live database or SIE needed
npm run cases          # live five-case proof script (seeded DB + SIE)
npm run doctor:sie     # check configured models are served; add -- --warm to pre-load
```

`npx tsx scripts/seed.ts --migrate-only` migrates without calling SIE. On Render the Docker entrypoint runs `scripts/migrate.mjs` whenever `DATABASE_URL` is set. GitHub Actions runs typecheck and unit tests on every pull request and on `main`.

## Docs

| Doc | What it covers |
| --- | --- |
| [docs/README.md](docs/README.md) | Index and reading order |
| [docs/architecture.md](docs/architecture.md) | System diagrams, sequences, ER diagram, multilingual design, safety, performance, deployment |
| [docs/tech-stack.md](docs/tech-stack.md) | Versions and why each was chosen |
| [docs/evaluation.md](docs/evaluation.md) | Judge script with exact inputs and expected results |
| [docs/system-evaluation.md](docs/system-evaluation.md) | Live Owner AI results: correctness, grounding, languages, safety, photos, latency |
| [docs/questions-grounded-answers.md](docs/questions-grounded-answers.md) | Every owner question with the answer, tools and grounding data |
| [docs/PRD.md](docs/PRD.md) | Product scope |
| [docs/product-decisions.md](docs/product-decisions.md) | Locked decisions and thresholds |
| [docs/agent-pipeline.md](docs/agent-pipeline.md) | SIE calls, match rules, stock and reorder rules, Owner AI search |
| [docs/database-schema.md](docs/database-schema.md) | Tables and migrations |
| [docs/backend-architecture.md](docs/backend-architecture.md) | Server modules and request flow |
| [docs/api.md](docs/api.md) | HTTP contracts |
| [docs/frontend-architecture.md](docs/frontend-architecture.md) | Screens |
| [docs/demo-cases.md](docs/demo-cases.md) | The five demo cases and counter question cases |
| [docs/connectors.md](docs/connectors.md) | Imports and exports, Tally, Google Sheets |
| [docs/customer-auth.md](docs/customer-auth.md) | Counter accounts |
| [docs/email-trust.md](docs/email-trust.md) | Receipts and reset notices |
| [docs/infrastructure.md](docs/infrastructure.md) | Render, Docker, env vars, daily brief scheduling |

## How to evaluate

The full click-by-click script is in [docs/evaluation.md](docs/evaluation.md). This table maps each Track 1 requirement to where it lives.

| Criterion | Where in the app | Code | How to verify |
| --- | --- | --- | --- |
| Three input formats | Counter chat: text box, audio file, image file | `lib/agent/read.ts` | Send `fixtures/case-01.txt` text, `fixtures/case-02.wav` voice, `fixtures/case-03.jpg` photo |
| Two or more languages | Counter and Owner AI | `lib/languages.ts`, `lib/reply-templates.ts` | Send "2 maggi aur 1 kg chini chahiye" (Hinglish), "ಒಂದು ಕೆಜಿ ಸಕ್ಕರೆ ಕೊಡಿ" (Kannada), "ஒரு கிலோ சர்க்கரை வேணும்" (Tamil), "ఒక కిలో చక్కెర కావాలి" (Telugu), "ഒരു കിലോ പഞ്ചസാര വേണം" (Malayalam) |
| Structured records | Order JSON on `/orders/:id`, `/api/orders/:id` | `lib/agent/extract.ts` | Open an order and read lines with `phrase`, `qty`, `sku`, `decision`, `match_confidence` |
| Messy name matched with confidence | Order lines | `lib/agent/match.ts`, `lib/agent/alias-match.ts` | "Maggi 12 wala box" resolves to MAGGI-12 with a confidence at or above 0.75 |
| Asks instead of guessing | Counter reply | `lib/agent/match.ts` | Send only "oil". Two oil SKUs exist, so the reply asks which one |
| Holds back on a rule | Counter reply | `lib/rules/stock.ts` | Ask for 10 toor dal when 4 are on hand (part-fill) and for out-of-stock rice (hold) |
| Reply in the customer's language | Counter reply | `lib/agent/reply.ts`, `lib/reply-templates.ts` | Each case above replies in the language it was sent in |
| Guard model checks messages | Reply JSON `guard_verdict` | `lib/agent/reply.ts` | Read `guard_verdict` on `/api/messages` |
| Money waits for a person | Cash on delivery or contactless; Owner AI writes | `lib/orders.ts`, `lib/owner-assistant-actions.ts` | Ask the Owner AI "set Maggi price to 50". It proposes and waits for Confirm |
| Structured JSON with messages | `/api/messages`, `/api/orders/:id` | `lib/orders.ts` | Each message row carries a `payload` JSON |
| Owner questions from live data | `/owner` AI chat | `lib/owner-ai-router.ts`, `lib/owner-ai-fast-path.ts`, `lib/owner-assistant.ts` | Ask "aaj ki sales", "kitna udhaar baaki hai", "which items are low on stock", "this week vs last week" |

Offline proof: `npm test` runs the full Vitest suite. No SIE key or database is needed.

## Limitations

- Live SIE behaviour is not covered by CI. Model ids not yet verified live are listed in [docs/agent-pipeline.md](docs/agent-pipeline.md). Extraction falls back automatically when a model is missing.
- Serverless serves only Whisper turbo, so Kannada and Tamil voice notes can be noisy. The counter shows the transcript for correction before sending.
- Non-English reply templates and Owner AI keyword lists for Hindi, Kannada, Tamil, Telugu and Malayalam (and their Latin-script mixes) were written without a native-speaker review.
- Voice notes and photos are read only for the counter and the Owner AI. There is no PDF input.
- One seeded shop. Payments are a mock `upi://pay` link, with no gateway.
- Owner AI routing statistics are held in memory and reset on restart. The daily brief scheduler runs in the web process, so it fires only while the service is awake.

## License

MIT. See [LICENSE](LICENSE).
