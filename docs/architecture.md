# Architecture

How BaatKhata is put together. Every diagram is Mermaid and renders on GitHub. Module paths are real. For model ids and thresholds see [agent-pipeline.md](agent-pipeline.md). For tables see [database-schema.md](database-schema.md).

## System context

```mermaid
flowchart LR
  customer[Customer]
  owner[Shop owner]
  tg[Telegram Bot API]
  wa[WhatsApp Cloud API]
  mail[Resend or SendGrid]
  sheets[Google Sheets]
  app[BaatKhata Next.js app]
  sie[SIE Serverless]
  pg[(Postgres and pgvector)]
  customer -->|text voice photo| app
  owner -->|desk and AI chat| app
  tg <-->|inbound and replies| app
  wa <-->|inbound and replies| app
  app -->|models via sie-sdk| sie
  app --> pg
  app -->|receipts PO drafts| mail
  app -->|optional push| sheets
```

One Next.js process serves the pages and the HTTP API. The browser never calls SIE and never sees `DATABASE_URL` or `SIE_API_KEY`.

## Components

```mermaid
flowchart TD
  subgraph UI[app/ pages]
    counter[counter]
    ownerdesk[owner desk]
    orderpage[orders id]
  end
  subgraph Routes[app/api]
    inbound[inbound]
    assistant[owner assistant]
    ops[reorders suppliers products ledger]
    hooks[webhooks telegram whatsapp telegram-owner]
    conn[owner connectors]
  end
  subgraph Domain[lib]
    read[agent read extract match reply]
    question[agent question]
    ownerai[owner-ai router fast-path composer]
    assist[owner-assistant tools]
    rules[rules stock reorder autonomy]
    orders[orders udhaar vendor-payables]
    siewrap[sie.ts]
  end
  db[(Postgres)]
  counter --> inbound
  ownerdesk --> assistant
  ownerdesk --> ops
  hooks --> inbound
  inbound --> read
  inbound --> question
  read --> rules
  assistant --> ownerai
  ownerai --> assist
  assist --> orders
  rules --> orders
  orders --> db
  read --> siewrap
  assist --> siewrap
```

| Area | Modules |
| --- | --- |
| Counter pipeline | `lib/agent/read.ts`, `extract.ts`, `rule-parse.ts`, `alias-match.ts`, `match.ts`, `reply.ts`, `question*.ts` |
| Rules (pure, tested without SIE) | `lib/rules/stock.ts`, `reorder.ts`, `autonomy.ts`, `lib/config/thresholds.ts` |
| Transactions | `lib/orders.ts`, `lib/udhaar.ts`, `lib/vendor-payables.ts`, `lib/products.ts` |
| Owner AI | `lib/owner-ai-router.ts`, `owner-ai-fast-path.ts`, `owner-assistant.ts`, `owner-assistant-*.ts`, `owner-money-check.ts` |
| Safety | `lib/counter-guardrails.ts`, `lib/owner-auth.ts`, `lib/rate-limit.ts`, `lib/email-reachable.ts` |
| Jobs | `lib/daily-brief-scheduler.ts`, `lib/sie-warmup.ts`, started from `instrumentation.ts` |

## Sequence: counter order

```mermaid
sequenceDiagram
  participant C as Customer
  participant API as POST /api/inbound
  participant R as read.ts
  participant S as SIE
  participant DB as Postgres
  C->>API: text, voice or photo
  API->>R: read input
  R->>S: Whisper or GLM-OCR (voice, photo)
  API->>API: rule parser and question rules
  API->>S: Gemma strict json_schema (only if rules cannot parse)
  API->>S: bge-m3 encode phrases
  API->>DB: alias match and pgvector top 8
  API->>S: Qwen3 reranker score
  API->>API: accept, ask or no match by threshold
  API->>DB: stock rules, order and lines saved (stock moves when the customer picks counter or contactless)
  API->>S: Qwen3Guard checks the reply template
  API-->>C: reply in customer language plus JSON
```

Rules go first. A plain list such as "2 colgate lal, 1 atta 5kg" is parsed without a model. Gemma runs only when rules cannot read a line (for example a Kannada script line). The SSE stream (`stream=1`) reports status as the steps run.

## Sequence: Owner AI question

```mermaid
sequenceDiagram
  participant O as Owner
  participant A as POST /api/owner/assistant
  participant RT as owner-ai-router
  participant FP as fast-path
  participant G as Gemma with tools
  participant T as Owner tools
  participant DB as Postgres
  O->>A: question
  A->>RT: classify by rules
  alt Tier 1 whole question understood
    RT->>FP: intent and period
    FP->>T: one read-only tool
    T->>DB: SELECT
    FP-->>O: template reply, no model call
  else Anything else
    loop up to 6 tool rounds
      A->>G: messages and tool list
      G->>T: tool call
      T->>DB: read, or build a pending plan
      T-->>G: structured result
    end
    A->>A: number post-check and write-claim check
    A-->>O: reply, or pending_action to confirm
  end
  O->>A: confirm_action
  A->>T: execute the plan
  T->>DB: write plus action_log
```

- The router (`lib/owner-ai-router.ts`) sends a question to tier 1 only when every word is a known keyword, a period word or filler. A leftover word, a write, or a multi-part question goes to the model.
- Calendar periods (this week, last month) are computed in code (`lib/shop-calendar.ts`), so the model never does date arithmetic.
- The post-check (`lib/owner-money-check.ts`, `correctSkuCount`) compares rupee amounts and counts in the model's reply to the tool results. A wrong total is replaced by the tool's number.
- Writes (`adjust_stock`, `restock_sku`, `bulk_price_change`, price changes, `send_vendor_email`) return `needs_confirmation`. Nothing changes until `confirm_action`.

### Owner AI on Telegram

The owner bot (`@baatkhataownerbot`) reaches the same `runOwnerAssistant` as the web desk, through `POST /api/webhooks/telegram-owner` (`lib/owner-telegram.ts`, `lib/webhooks/telegram-owner.ts`).

- Transport trust: Telegram must send the secret header (the owner webhook secret from the dashboard or `TELEGRAM_OWNER_WEBHOOK_SECRET`, constant time compare). Without it the route returns 403.
- Owner trust: a chat is locked until the owner sends the password, checked by `ownerPinAccepts`. Failures are rate limited with `lib/rate-limit.ts` (`owner-tg:<chat>` and `owner-tg:all`). The password message is deleted and never stored. A successful unlock writes an `owner_telegram_sessions` row valid for 12 hours.
- Writes keep confirm-then-act: the pending action is stored with a one-time button nonce and runs only on the Confirm tap.
- Errors are mapped to short messages. SIE and provider text stays in the server log.

## Sequence: daily brief

```mermaid
sequenceDiagram
  participant SCH as daily-brief-scheduler
  participant DB as Postgres
  participant B as daily-brief.ts
  participant CH as Telegram or WhatsApp
  loop every minute
    SCH->>SCH: Asia/Kolkata clock reached send time?
    SCH->>DB: INSERT shop_daily_brief_log (shop, day)
    alt row inserted, this instance owns the day
      SCH->>B: build brief from SQL
      B->>DB: sales, stock, udhaar, vendor dues
      SCH->>CH: send text
      SCH->>DB: mark sent or failed
    else already claimed
      SCH->>SCH: skip
    end
  end
```

No model is called. The text comes from per-language templates (`lib/daily-brief-templates.ts`). The day is claimed before the send, so restarts and multiple instances send at most once per shop per India day. A failed send is retried at least 5 minutes later, up to 3 attempts. `POST /api/cron/daily-summary` sends the same brief on demand.

## Data model

```mermaid
erDiagram
  shops ||--o{ products : has
  shops ||--o{ customers : has
  shops ||--o{ suppliers : has
  suppliers ||--o{ products : supplies
  customers ||--o{ orders : places
  orders ||--o{ order_lines : contains
  products ||--o{ order_lines : sold_as
  products ||--o{ stock_ledger : moves
  products ||--o{ sales_daily : sells
  products ||--o{ reorder_drafts : restocked_by
  customers ||--o{ customer_ledger : owes
  suppliers ||--o{ vendor_ledger : paid
  shops ||--o{ action_log : audits
  shops ||--o{ shop_daily_brief_settings : configures
  shops ||--o{ shop_daily_brief_log : records
```

| Table | Role |
| --- | --- |
| `orders`, `order_lines` | One order per list. Lines hold phrase, qty, matched SKU, decision and confidence. Money is integer paise. |
| `products` | Catalogue with `aliases text[]` and a `vector(1024)` embedding. |
| `stock_ledger` | Every stock change as a signed delta with a reason. `products.on_hand` changes in the same transaction. |
| `sales_daily` | Per SKU per day, with `is_observed`, for reorder confidence. |
| `customer_ledger` (udhaar), `vendor_ledger` | Append-only credit and payables entries. |
| `reorder_drafts`, `autonomy_rules` | Shelf agent drafts and the optional auto-create rules. |
| `messages` | Every inbound and outbound message with `payload` JSON and `guard_verdict`. |
| `action_log` | Owner and agent writes, used for audit and undo. |
| `shop_daily_brief_settings`, `shop_daily_brief_log` | Brief config and the once-per-day claim. |

Migrations `001` to `027` live in `db/migrations/`.

## Multilingual design

- **11 chat languages:** English, Hindi, Hinglish, Kannada, Kanglish, Tamil, Tanglish, Telugu, Telgish, Malayalam, Malayalish (`lib/languages.ts` knows more ids for detection).
- **Detection is code, not the model.** Script first (Devanagari, Kannada, Tamil, Telugu, Malayalam), then a few distinctive Latin words for Kanglish, Tanglish, Telgish and Malayalish. An ambiguous turn falls back to the account or shop default.
- **Replies are fixed templates** (`lib/reply-templates.ts`) with numbers filled from the JSON. The chat model does not paraphrase them. Customers get their own language back. The owner reply language is a Settings default (`shops.owner_language`) with per-turn detection.
- **Script variants.** When a product is created or seeded, `lib/agent/script-variants.ts` writes its name in Hindi, Kannada, Tamil, Telugu and Malayalam using MADLAD, then Hy-MT2 as fallback. A gate (`script-variants-gate.ts`) keeps a variant only if it is in the target script, differs from the Latin name and is not a duplicate. Variants are plain aliases embedded with the name. `npm run backfill:variants` fills existing products, and `--revalidate` removes bad ones.
- **Non-English wording** in templates and Owner AI keyword lists was written without a native reviewer. This is marked `NEEDS NATIVE-SPEAKER REVIEW` in the source.

## Safety and trust

```mermaid
flowchart TD
  req[Request] --> who{Route type}
  who -->|owner route| pin{Valid bk_owner cookie}
  pin -->|no| deny[401]
  pin -->|yes| tools[Owner tools]
  who -->|counter route| cg[counter-guardrails]
  cg -->|owner tool name| blocked[Blocked]
  cg -->|customer data only| cust[Counter agent]
  tools --> write{Write?}
  write -->|yes| confirm[Pending plan and Confirm]
  write -->|no| read[Read result]
  confirm --> log[action_log and undo snapshot]
  cust --> guard[Guard model and code number check]
```

- **Owner auth.** `OWNER_PIN` sets the owner desk lock. A signed `bk_owner` cookie, a constant-time compare and a rate limiter with lockout protect login (`lib/owner-auth.ts`, `lib/rate-limit.ts`). All owner routes return 401 without the cookie.
- **Counter cannot call owner tools.** `lib/counter-guardrails.ts` lists `OWNER_ONLY_TOOL_NAMES`. Owner-only modules are never imported from counter code, and tests enforce both.
- **Confirm-then-act.** Stock, price, restock and vendor-send writes build a pending plan. The owner confirms once. Catalogue writes keep an undo snapshot in `action_log`.
- **Append-only ledgers.** `stock_ledger`, `customer_ledger` and `vendor_ledger` are only inserted into. A correction is a new entry.
- **Guard model.** `Qwen/Qwen3Guard-Gen-4B` checks each counter reply. A code check confirms quantity, unit price and total equal the JSON. A guard timeout is not an unsafe verdict.
- **No raw SIE errors reach customers.** SDK errors map to `SieConfigError`, `SieAuthError` and `SieRequestError`, and the counter shows a plain message or falls back to rules.
- **Reserved email domains.** `lib/email-reachable.ts` rejects `.invalid`, `.test`, `.example`, `.localhost` and `example.com/org/net`, so receipts are not sent to addresses that cannot receive mail.
- **Signed download links.** Owner exports are served from `/api/owner/connectors/download?token=`, which needs the owner session and a 10 minute token.
- **Spreadsheet formula safety.** Exported cells starting with `=`, `+`, `-` or `@` get a leading `'` ([connectors.md](connectors.md)).

## Performance

- **Rules first.** Rule parsing and alias matching answer most plain lists with no model call. Bare digits never call a model.
- **Owner AI fast path.** Common read-only questions are answered by one tool and a template with no model call.
- **Lazy loading.** Owner desk sections load on demand (`lib/owner-lazy-sections.ts`).
- **Budgets and fallbacks.** The primary chat model gets 20 seconds, the fallback 9, and the chain stops at 45, after which rules answer. The guard waits at most 8 seconds.
- **Warm-up and keep-warm.** The server warms chat, embed, rerank and guard about 3 seconds after start. `SIE_KEEP_WARM_MINUTES` repeats a smaller warm-up. The Owner chat shows a status line while a cold model starts.
- **Embedding batch.** All customer phrases are encoded in one call, then shortlisted and reranked in parallel.

## Deployment

```mermaid
flowchart LR
  gh[GitHub main] --> render[Render Blueprint render.yaml]
  render --> img[Docker image, non-root]
  img --> boot[scripts/docker-boot.sh]
  boot --> mig[node scripts/migrate.mjs]
  mig --> srv[Next standalone server]
  srv --> disk[(1 GB uploads disk)]
  srv --> rpg[(Render Postgres)]
  srv --> sie[SIE Serverless]
```

- One paid Render web service (Docker, one instance, health check `/api/health`) and one Render Postgres in the same region.
- Pending SQL migrations run on every boot when `DATABASE_URL` is set. Applied files are tracked in `schema_migrations`.
- Secrets are runtime environment variables (`sync: false` in `render.yaml`). Nothing secret is built into the image.
- CI runs typecheck and unit tests. The live five-case script runs by hand. See [infrastructure.md](infrastructure.md).
