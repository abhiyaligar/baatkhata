# Database schema

Postgres 16 or newer with the `vector` extension (the live Render database runs 18). Enable `vector` before the tables that use it. Money is `integer` paise. Ids are `uuid` with `gen_random_uuid()`. Timestamps are `timestamptz` default `now()`.

The migration files belong in `db/migrations/` and must match this document. Apply them with `npm run migrate` (or `psql`) using the **external** database URL (`sslmode=require`). On Render, the web service applies pending files on every boot. See [infrastructure.md](infrastructure.md).

```sql
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
```

If the first `bge-m3` encode response is not 1024 dimensions, change `vector(1024)` to that size before seeding. Do not seed twice into the wrong width.

## shops

One row in the demo.

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid pk | |
| name | text not null | |
| owner_phone | text not null | Used in the `wa.me` link. |
| owner_language | text not null | Owner AI reply language: `hi`, `hinglish`, `en`, `kn`, `kanglish`, `ta`, `tanglish`, `te`, `telgish`, `ml` or `malayalish` (migration 021). Default `hi`. |
| owner_language_locked | boolean not null | True after the owner chose a language with `/language` (Settings does not set it). Then `owner_language` beats per-message detection. Default false (migration 032). |
| upi_vpa | text not null | Mock VPA only. |
| created_at | timestamptz | |

## suppliers

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid pk | |
| shop_id | uuid not null | fk shops |
| name | text not null | |
| lead_time_days | integer not null | Check ≥ 0. |
| phone | text | Nullable. Used for WhatsApp PO messages. |
| notes | text | Nullable. |
| preferred_channel | text not null | `none`, `telegram`, `email`, or legacy `whatsapp`. Default `none`. |
| telegram_chat_id | text | Numeric chat id. Null unless Telegram POs are used. |
| email | text | Vendor email for PO drafts. Null unless email channel is used. |
| active | boolean not null | Default true. |

Bot tokens are not stored on this table. They live in `TELEGRAM_USER_BOT_TOKEN` (legacy `TELEGRAM_BOT_TOKEN`), `WHATSAPP_TOKEN`, and `WHATSAPP_PHONE_NUMBER_ID`, or in `telegram_bot_config` and `whatsapp_config` when saved from the dashboard.

## telegram_bot_config

Telegram bot settings saved from the owner dashboard. Global per deployment, one row per bot. Added in migration 029.

| Column | Type | Notes |
| --- | --- | --- |
| bot | text primary key | `user` (customer bot) or `owner` (Owner AI bot). |
| token_enc | text | Bot token, AES-256-GCM ciphertext (key derived from `SESSION_SECRET`). Null means use env. |
| webhook_secret_enc | text | Webhook secret, same encryption. Null means use env. |
| owner_chat_ids | text | Owner bot only. Comma separated chat id allowlist. Not a secret. |
| updated_at | timestamptz not null | Default now(). |

## whatsapp_config

WhatsApp Cloud API settings saved from the owner dashboard. Global per deployment, a single row (`id` is always true). Added in migration 031.

| Column | Type | Notes |
| --- | --- | --- |
| id | boolean primary key | Always true. |
| token_enc | text | Access token, AES-256-GCM ciphertext. Null means use env. |
| phone_number_id | text | Meta phone number id. Not a secret. Null means use env. |
| verify_token_enc | text | Webhook verify token, same encryption. Null means use env. |
| app_secret_enc | text | Meta app secret for `X-Hub-Signature-256`, same encryption. Null means use env. |
| updated_at | timestamptz not null | Default now(). |

## products

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid pk | |
| shop_id | uuid not null | fk shops |
| supplier_id | uuid not null | fk suppliers |
| sku | text not null | Unique per shop. |
| name | text not null | Display name. |
| aliases | text[] not null | Hindi and Hinglish nicknames. |
| unit | text not null | `pcs`, `kg`, `box`, and similar. |
| price_paise | integer not null | Check ≥ 0. |
| on_hand | numeric not null | Check ≥ 0. Must equal the sum of `stock_ledger.delta` for this product. |
| safety_days | integer not null | Check ≥ 0. |
| embedding | vector(1024) | Null until seed encodes aliases. |
| active | boolean not null | Default true. |
| cost_paise | integer | Optional cost price (migration 018). Check ≥ 0. |
| cost_is_placeholder | boolean not null | True when the cost is the 85 percent placeholder (migration 027). |
| substitute_group | text | Optional staple family (`rice`, `milk`, `soap`, …). OOS holds suggest in-stock SKUs in the same group. |

Unique `(shop_id, sku)`.

### Demo catalogue (migration 022)

`db/migrations/022_catalogue_expansion_150.sql` adds 202 kirana SKUs (ids `66666666-…`), 100 vendors (`77777777-…`, no phone, email or channel) and 100 demo customers (`88888888-…`, `@baatkhata.invalid` emails, a password hash that never verifies) to the seeded shop. The 21 seed SKUs and Sharma Wholesale are not touched. Opening stock is written as `seed` ledger rows, and each SKU gets the same seven days of `sales_daily` as the seed. Every insert is idempotent. `npm run seed` applies it again after `db/seed.sql`, because on a fresh database the migration runs before the shop exists.

Prices are approximate late-2026 MRPs and `cost_paise` is 85% of price. The owner must check both before trusting margin numbers. New SKUs have a null `embedding` and only Latin, Hindi and Kannada aliases. Run `npm run backfill:variants -- --revalidate` on Render to add Tamil, Telugu and Malayalam aliases and encode the embeddings. Until then these SKUs match through their aliases only.

`db/migrations/027_placeholder_costs.sql` adds `products.cost_is_placeholder` and sets `cost_paise = round(price_paise * 0.85)` only where `cost_paise IS NULL` (the 21 seed SKUs), flagging those rows and writing one `action_log` entry per shop (`placeholder_costs_set`, note "placeholder cost (85% of price)"). It never overwrites an owner-set cost and is idempotent. Saving a cost through `updateProduct` clears the flag. The owner product editor has no cost field yet, so the flag is not shown in the UI.

**Margin sales source.** Margin_report, best_margin_items, Analytics margin and the daily brief margin all use `sales_daily` units x the product's current `price_paise` (`lib/sales-source.ts`), the same table as weekly_sku_sales, slow_movers and clearance_suggestions. This includes the demo history, which exists only in `sales_daily`. Revenue uses today's price, not the price on the day of sale.

## customers

Web accounts are created at signup (email + password_hash). Bot peers are created when Telegram/WhatsApp first messages (channel id set, email null). A spoken name in a list updates `name` on the scoped customer; it does not invent a second web account.

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid pk | |
| shop_id | uuid not null | fk shops |
| name | text not null | |
| phone | text | Nullable. |
| language_locked | boolean not null | True after `/language <name>` (Settings does not set it). Then `language` beats per-message detection. Default false (migration 032). |
| language | text not null | Default chat language preference (`hi`, `hinglish`, `kn`, `kanglish`, …). Set at signup / Settings for web accounts. |
| email | text | Unique per shop when set. Required with password_hash for web auth. |
| password_hash | text | `scrypt$salt$hash`. Null for bot-only peers. |
| telegram_chat_id | text | Unique per shop when set. |
| whatsapp_remote_id | text | Unique per shop when set. |
| created_at | timestamptz | |

## chat_threads

Private tabs per customer. Web **New chat** inserts a row. Bot peers get one thread.

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid pk | |
| shop_id | uuid not null | fk shops |
| customer_id | uuid not null | fk customers |
| title | text not null | Default `Chat`. |
| created_at | timestamptz | |
| updated_at | timestamptz | Bumped when a message is saved. |

## orders

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid pk | |
| shop_id | uuid not null | fk shops |
| customer_id | uuid | Nullable fk customers. |
| status | text not null | See list below. |
| pay_method | text | `counter`, `upi`, or null. |
| subtotal_paise | integer not null | Sum of fulfilled line totals. |
| total_paise | integer not null | Same as subtotal. No tax and no promo in this demo. |
| upi_link | text | Null unless status is `upi_draft`. |
| input_format | text not null | `text`, `voice`, `image`. |
| language | text | |
| raw_text | text not null | Transcript or OCR text. |
| upload_path | text | Relative path under `/var/data/uploads`. Null for typed text. |
| created_at | timestamptz | |

`status` is one of:

`needs_name`, `needs_clarification`, `confirming_done`, `awaiting_payment_choice`, `held_for_counter`, `upi_draft`, `confirmed`, `paid`, `on_credit`, `cancelled`, `rejected` (check constraint from migration 024). Orders also carry `fulfillment` (`pickup` or `delivery`, migration 020), `delivery_note`, `paid_at`, `cancelled_at`, `cancel_reason` and `payment_reminded_at` (migration 015).

A short line is not a separate order status. The line's `decision` is `part_fill` or `hold`, and the order stays `awaiting_payment_choice` until the customer answers. Counter then becomes `held_for_counter`. Contactless becomes `upi_draft`. Stock moves only on that payment step, and only by `fulfilled_qty`.

## order_lines

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid pk | |
| order_id | uuid not null | fk orders |
| product_id | uuid | Null when decision is `ask` or `no_match`. |
| raw_phrase | text not null | |
| qty | numeric not null | Requested. |
| fulfilled_qty | numeric not null | Default 0. |
| price_paise | integer | Null until a SKU is accepted. |
| line_total_paise | integer | `fulfilled_qty * price_paise`. |
| match_confidence | numeric | Null when there is no candidate. |
| match_reason | text not null | Short, shown in the UI. |
| decision | text not null | `accept`, `part_fill`, `hold`, `ask`, `no_match`. |

## stock_ledger

Append-only. Do not update rows.

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid pk | |
| product_id | uuid not null | fk products |
| delta | numeric not null | Negative when an order holds goods. |
| reason | text not null | `order_hold`, `seed`, `delivery`. |
| order_id | uuid | Nullable fk orders. |
| created_at | timestamptz | |

## sales_daily

| Column | Type | Notes |
| --- | --- | --- |
| shop_id | uuid not null | fk shops |
| product_id | uuid not null | fk products |
| day | date not null | |
| qty | numeric not null | |
| is_observed | boolean not null | False means the day is missing, not zero sales. |

Primary key `(shop_id, product_id, day)`.

Reorder confidence uses the last 7 days: observed days divided by 7. See [agent-pipeline.md](agent-pipeline.md).

## autonomy_rules

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid pk | |
| shop_id | uuid not null | fk shops |
| supplier_id | uuid | Null means any supplier. |
| enabled | boolean not null | Default false. |
| max_paise | integer not null | |
| min_confidence | numeric not null | |

Seed one disabled row.

## reorder_drafts

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid pk | |
| shop_id | uuid not null | fk shops |
| product_id | uuid not null | fk products |
| supplier_id | uuid not null | fk suppliers |
| suggested_qty | numeric not null | |
| confidence | numeric not null | |
| explanation | text not null | The sentence on the owner card. |
| status | text not null | `pending_owner`, `auto_created`, `rejected`, `confirmed`, `delivered`. |
| autonomy_rule_id | uuid | Null when a person must confirm. |
| created_at | timestamptz | |
| resolved_at | timestamptz | |

## messages

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid pk | |
| shop_id | uuid not null | fk shops |
| order_id | uuid | Nullable fk orders. |
| reorder_id | uuid | Nullable fk reorder_drafts. |
| customer_id | uuid | Required for new `audience=customer` rows. |
| chat_thread_id | uuid | Required for new `audience=customer` rows. |
| direction | text not null | `in` or `out`. |
| audience | text not null | `customer` or `owner`. |
| language | text | |
| body | text not null | |
| guard_verdict | jsonb | Null on inbound. |
| blocked | boolean not null | Default false. |
| payload | jsonb not null | The structured JSON saved with the message. |
| created_at | timestamptz | |

`orders.chat_thread_id` links an order to the private tab that created it.

## action_log

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid pk | |
| shop_id | uuid not null | fk shops |
| actor | text not null | `agent` or `owner`. |
| action | text not null | For example `match_accept`, `reorder_auto_create`, `reorder_blocked`, `sku_created`, `sku_updated`, `stock_adjusted`. |
| detail | jsonb not null | Catalogue writes include `source` (`manual` or `catalogue_ai`). |
| created_at | timestamptz | |

## shop_channels

Which bot sends owner notes. Tokens are not stored here.

| Column | Type | Notes |
| --- | --- | --- |
| shop_id | uuid pk | fk shops |
| channel | text not null | `none`, `whatsapp`, or `telegram`. |
| telegram_chat_id | text | Numeric chat id. Null unless Telegram is selected. |
| updated_at | timestamptz | |

## password_reset_tokens

One-time reset codes (migration 014). Only the hash is stored.

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid pk | |
| customer_id | uuid not null | fk customers, cascade delete |
| token_hash | text not null | Unique. |
| expires_at | timestamptz not null | 15 minutes after issue. |
| used_at | timestamptz | Set on first use. |
| created_at | timestamptz | |

## autonomy_sku_rules

Per-SKU override for auto-created reorders (migration 017). `autonomy_rules` also gained `daily_cap_paise`.

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid pk | |
| shop_id, product_id | uuid not null | Unique together. fk products. |
| blocked | boolean not null | True means never auto-create this SKU. |
| max_paise | bigint | Optional per-SKU cap. Check ≥ 0. |

## customer_ledger (udhaar)

What customers owe the shop (migration 024). Append-only: a database trigger rejects `UPDATE` and `DELETE`. A correction is a reversing row (`reversed_of`, unique).

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid pk | |
| shop_id, customer_id | uuid not null | fk shops, customers |
| order_id | uuid | Nullable fk orders. One `credit` and one `payment` per order at most. |
| kind | text not null | `credit`, `payment` or `adjustment`. |
| sign | smallint not null | +1 for credit, -1 for payment, either for adjustment. |
| amount_paise | integer not null | Greater than 0. |
| method | text | `cash` or `upi`. |
| note | text | |
| created_by | text not null | `owner` or `agent`. |
| reversed_of | uuid | fk to the entry this one reverses. |
| created_at | timestamptz | |

Balance is the sum of `sign * amount_paise` per customer.

## vendor_ledger (payables)

What the shop owes vendors (migration 025, plus `suppliers.credit_days`, 0 to 365). Append-only by trigger, same reversal rule.

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid pk | |
| shop_id, vendor_id | uuid not null | fk shops, suppliers |
| reorder_id | uuid | Nullable fk reorder_drafts. |
| kind | text not null | `bill`, `payment` or `adjustment`. |
| sign | smallint not null | +1 for bill, -1 for payment. |
| amount_paise | integer not null | Greater than 0. |
| method | text | `cash`, `upi`, `bank` or `cheque`. |
| reference | text | Bill number or payment reference. |
| due_date | date | Only on bills. |
| note, created_by, reversed_of, created_at | | As in `customer_ledger`. |

## shop_daily_brief_settings and shop_daily_brief_log

Daily brief config and the once-per-day claim (migration 026).

| Table | Columns |
| --- | --- |
| `shop_daily_brief_settings` | `shop_id` pk, `enabled` (default true), `send_time` (`HH:MM`, default `08:00`, India time), `updated_at` |
| `shop_daily_brief_log` | pk `(shop_id, brief_day)`, `status` (`sending`, `sent`, `failed`, `no_channel`), `channel`, `error`, `attempts`, `claimed_at`, `sent_at` |

## owner_telegram_sessions

Owner AI over Telegram (migration 028). One row per unlocked private chat. The owner password is never stored.

| Column | Type | Notes |
| --- | --- | --- |
| chat_id | text pk | Telegram chat id. |
| shop_id | uuid not null | fk shops, cascade delete. |
| authed_at | timestamptz not null | When the password was accepted. |
| expires_at | timestamptz not null | 12 hours after unlock. Expired rows are deleted on next use. |
| history | jsonb not null | Last 20 turns of the Owner AI conversation. |
| session | jsonb not null | Owner AI session memory (last SKU, last vendor). |
| pending_action | jsonb | A write waiting for Confirm or Cancel, with its button nonce. Survives restarts. |
| updated_at | timestamptz not null | |

## Migrations

| Files | What they add |
| --- | --- |
| 001 | Core tables, `vector` and `pgcrypto`. |
| 002, 003, 009, 013 | Owner ops and `shop_channels`, vendor channels and email, owner chat language. |
| 004, 016 | Customer auth, `chat_threads`, customer archive and merge. |
| 005, 015, 012 | Stock ledger reasons, order lifecycle, `confirming_done` status. |
| 006, 007, 008, 010, 011 | Alias, milk, quality, brand depth and kirana alias catalogue updates. |
| 014 | One open reorder per SKU, `password_reset_tokens`. |
| 017, 018, 019, 020, 021 | SKU autonomy rules, product cost, shop profile and PIN, fulfillment, all owner languages. |
| 022, 023 | Demo catalogue of about 200 SKUs, vendors and customers, and the rebased sales history. |
| 024, 025 | `customer_ledger` and `vendor_ledger`. |
| 026, 027 | Daily brief tables, placeholder cost flag. |
| 028 | `owner_telegram_sessions` for Owner AI on Telegram. |

28 files in total. `scripts/migrate.mjs` applies them in order and records each in `schema_migrations`.

## Seed shape

- 1 shop, 1 or 2 suppliers, 21 seeded staples with Hindi/Hinglish/Kannada brand aliases and substitute groups, including sugar and tea. Migration 022 then adds the larger demo catalogue.

- 14 days of `sales_daily`.
- One toothbrush (or the same idea under a clear SKU) below safety stock with 7 observed days, so a reorder draft is due.
- One SKU with fewer than 70% observed days, so autonomy must refuse it even if a rule is enabled.
- Two oil SKUs that share the vague alias "oil", so the photo case can ask.
- One alias "Maggi 12 wala box" that maps to a single SKU, so the voice case can match.

Embedding happens in the seed script after SIE is configured. The SQL seed can leave `embedding` null and a following script fills it.
