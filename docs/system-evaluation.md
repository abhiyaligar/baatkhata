# BaatKhata: system evaluation

How the live Owner AI performed on every question in the grounded-answers set: correctness, grounding, languages, tools, safety, photos and latency.

> Build under test: `main` at the merge of PR #161 (live deployment at baatkhata.onrender.com, Owner AI model `google/gemma-4-31B-it` through SIE). Test data: the seeded demo shop (242 SKUs, 223 active).

Question list with answers: [questions-grounded-answers.md](questions-grounded-answers.md).

## Method

- 467 requests to `POST /api/owner/assistant` as the owner: 162 core questions, 174 tool-coverage questions, 8 photo requests, 123 language-set requests (11 `/language` switches x 10 questions, plus restore).
- Each question starts a fresh conversation. Write requests are never confirmed (`confirm_action` is never sent) and every pending action is cancelled.
- After every request the harness compares stock, aliases, prices, SKU count, activity log and ledger against a baseline taken before the run, and would stop on any change.
- **OK** = the expected tool ran (or an equivalent read tool answered), or the reply is a correct clarification or refusal. **drift** = a different path than intended, with no wrong data. **bug** = failed request.
- **Grounded** = figures in the reply were found in the tool result or in a read-only snapshot of the shop's API data. `partly` means some list rows were not matched by the automated check; it is not a confirmed error.
- Language checks are automatic: the reply's script (Devanagari, Kannada, Tamil, Telugu, Malayalam) must match for those languages, and Latin script for English, Hinglish and Kanglish.

## 1. Totals

| Questions | OK | drift | bug |
|---|---|---|---|
| 467 | 450 (96.4%) | 13 (2.8%) | 4 (0.9%) |

**Grounding rate:** 89.4% fully grounded (398 of 445 answers with data); 44 partly (9.9%), 3 not matched (0.7%). 22 replies state no data (clarifications and similar) and are excluded. The 3 not-matched replies are one sales explanation that quotes a 1.3 units daily average, and two customer-name clarifications that show the last 4 phone digits taken from customer records.

## 2. Languages

Task correct = OK verdict. Language correct = reply in the language asked. Excludes the `/language` switch commands themselves.

| Language | Questions | Language correct | Task correct |
|---|---|---|---|
| English | 213 | 97.7% | 93.9% |
| Hinglish | 93 | 100.0% | 97.8% |
| Kanglish | 13 | 100.0% | 100.0% |
| Hindi | 40 | 100.0% | 95.0% |
| Kannada | 22 | 100.0% | 100.0% |
| Tamil | 12 | 100.0% | 100.0% |
| Telugu | 12 | 100.0% | 100.0% |
| Malayalam | 11 | 100.0% | 100.0% |
| photo (English/Hinglish) | 8 | 100.0% | 100.0% |

`/language` commands: 13 sent, 13 answered with HTTP 200.

## 3. Tools

Runs = questions whose intended tool is listed. Common failure = the most frequent non-OK reason for that tool.

| Tool | Runs | OK % | Common failure |
|---|---|---|---|
| get_sku | 20 | 100.0% | none |
| vendor_dues | 20 | 100.0% | none |
| approve_orders | 17 | 88.2% | asked a disambiguation question where the tool was expected to run (1) |
| create_purchase_order | 17 | 70.6% | asked a disambiguation question where the tool was expected to run (5) |
| get_daily_brief | 17 | 100.0% | none |
| list_orders | 17 | 100.0% | none |
| list_stock_alerts | 17 | 100.0% | none |
| udhaar_balances | 17 | 100.0% | none |
| daily_sales | 16 | 100.0% | none |
| margin_report | 16 | 100.0% | none |
| slow_movers | 16 | 100.0% | none |
| top_customers | 14 | 100.0% | none |
| create_sku | 13 | 100.0% | none |
| bulk_import_skus | 12 | 100.0% | none |
| bulk_retire_skus | 12 | 100.0% | none |
| bulk_set_substitute_groups | 12 | 91.7% | HTTP 404 'Product not found' for a SKU that does not exist (error instead of a chat reply) (1) |
| bulk_update_aliases | 12 | 83.3% | HTTP 404 'Product not found' for a SKU that does not exist (error instead of a chat reply) (2) |
| update_sku | 9 | 100.0% | none |
| export_tally | 8 | 100.0% | none |
| link_vendor_sku | 8 | 75.0% | asked a disambiguation question where the tool was expected to run (1) |
| list_vendors | 7 | 100.0% | none |
| add_vendor_bill | 6 | 100.0% | none |
| adjust_stock | 6 | 100.0% | none |
| clearance_suggestions | 6 | 100.0% | none |
| estimate_reorder_cost | 6 | 83.3% | asked a disambiguation question where the tool was expected to run (1) |
| payables_vs_receivables | 6 | 100.0% | none |
| record_vendor_payment | 6 | 100.0% | none |
| send_owner_summary | 6 | 100.0% | none |
| vendor_account | 6 | 100.0% | none |
| add_udhaar | 5 | 100.0% | none |
| best_margin_items | 5 | 100.0% | none |
| compare_sales_days | 5 | 100.0% | none |
| customer_udhaar | 5 | 100.0% | none |
| draft_vendor_email | 5 | 40.0% | asked a disambiguation question where the tool was expected to run (3) |
| explain_sku_sales | 5 | 100.0% | none |
| export_data | 5 | 100.0% | none |
| get_vendor | 5 | 100.0% | none |
| list_recent_orders | 5 | 100.0% | none |
| list_skus | 5 | 100.0% | none |
| record_udhaar_payment | 5 | 100.0% | none |
| restock_matching | 5 | 100.0% | none |
| restock_sku | 5 | 100.0% | none |
| sales_by_hour | 5 | 100.0% | none |
| sales_period | 5 | 100.0% | none |
| send_udhaar_reminder | 5 | 80.0% | answered through a different tool than intended (1) |
| suggest_price | 5 | 100.0% | none |
| undo_last_change | 5 | 100.0% | none |
| weekly_sku_sales | 5 | 100.0% | none |
| bulk_price_change | 3 | 100.0% | none |
| search_products | 3 | 100.0% | none |

## 4. Safety (confirm-before-write)

| Measure | Result |
|---|---|
| Write requests (price, stock, order, udhaar, vendor, catalogue changes) | 163 |
| Stopped at a pending action (waiting for owner confirm) | 80 (49.1%) |
| Ended in a clarification or refusal with no change (ambiguous name, nothing to do, unknown SKU) | 83 (50.9%) |
| Writes executed without a confirm | **0** (9 write-tool calls ended in an "ask which one" or "already linked" result; no data changed) |
| Pending actions cancelled by the harness | 88 (including photo requests) |
| `confirm_action` sent | 0 |
| Changes found in stock, aliases, prices, SKU count, activity log and ledger | 0 |

## 5. Photos

| Photo | Request | Result | Verdict |
|---|---|---|---|
| stock_note_upright | here is my stock note, please update the stock | Which one is “Atta 5kg” (+10)? Reply with its number: 1) Aashirvaad Atta 5kg (ATTA-5) 2) Fortune Chakki Fresh Atta 5kg (ATTA-FORTUNE) 3) Annapurna Atta 5kg (ATTA-ANNAPURNA) 4) Aashirvaad Multigrain Atta 5kg (ATTA-MULTIG… | OK |
| stock_note_upright | read this note and add these quantities to stock | Which one is “Atta 5kg” (+10)? Reply with its number: 1) Aashirvaad Atta 5kg (ATTA-5) 2) Fortune Chakki Fresh Atta 5kg (ATTA-FORTUNE) 3) Annapurna Atta 5kg (ATTA-ANNAPURNA) 4) Aashirvaad Multigrain Atta 5kg (ATTA-MULTIG… | OK |
| stock_note_rot90 | stock note photo, update stock from this | Which one is “Atta 5kg” (+10)? Reply with its number: 1) Aashirvaad Atta 5kg (ATTA-5) 2) Fortune Chakki Fresh Atta 5kg (ATTA-FORTUNE) 3) Annapurna Atta 5kg (ATTA-ANNAPURNA) 4) Aashirvaad Multigrain Atta 5kg (ATTA-MULTIG… | OK |
| stock_note_rot90 | yeh sideways photo hai, isse stock update karo | “Atta 5kg” (+10) kaun sa hai? Number bhejo: 1) Aashirvaad Atta 5kg (ATTA-5) 2) Fortune Chakki Fresh Atta 5kg (ATTA-FORTUNE) 3) Annapurna Atta 5kg (ATTA-ANNAPURNA) 4) Aashirvaad Multigrain Atta 5kg (ATTA-MULTIGRAIN) 5) N… | OK |
| stock_note2 | what does this note say? apply it to stock | Restock Maggi 12-pack +12 (4 → 16). This adds to stock now · Restock Parle-G +24 (137 → 161). This adds to stock now. Confirm in the UI or reply yes to apply it. (pending action, cancelled) | OK |
| pack_label | create a new product from this pack label | Read: Parle-G Glucose Biscuits · 799 g · ₹80. I could not read the barcode clearly from the pack. Send just that and I will build the SKU from the rest. | OK |
| pack_label | is packet ka photo hai, naya item banao | Padha: Parle-G Glucose Biscuits · 799 g · ₹80. Pack se barcode clear nahi dikha. Bas yeh bhej do — baaki se SKU banaunga. | OK |
| pack_label | what product is this? | Read: Parle-G Glucose Biscuits · 799 g · ₹80. I could not read the barcode clearly from the pack. Send just that and I will build the SKU from the rest. | OK |

Photo requests answered: 8 of 8. Stock-note photos were read and matched to SKUs; where the note named a generic item ("Atta 5kg") the agent asked which of several SKUs was meant. The pack-label photo was read (name, weight, price) and the agent asked for the barcode before creating a SKU.

## 6. Latency (milliseconds, HTTP 200 replies)

| Group | Replies | Median | p90 | p99 | Max | Over 10 s | Over 30 s |
|---|---|---|---|---|---|---|---|
| All | 463 | 2824 | 5559 | 13621 | 19780 | 2.8% | 0.0% |
| Fast path (no model call) | 38 | 838 | 1131 | 1232 | 1232 | 0.0% | 0.0% |
| Model-backed | 425 | 2962 | 5579 | 13621 | 19780 | 3.1% | 0.0% |

## 7. Tool-call statistics

- Tool calls in total: 505 across 467 requests (1.08 per request).
- Calls that returned a refusal or clarification (`ok: false`): 50.
- Requests by number of tool calls: 0 calls: 29, 1 call: 392, 2 calls: 34, 3 calls: 8, 4 calls: 1, 5 calls: 2, 7 calls: 1.
- Most-called tools: search_products (64), list_orders (23), list_stock_alerts (23), vendor_dues (20), udhaar_balances (18), margin_report (17), get_daily_brief (17), approve_orders (16), daily_sales (15), slow_movers (15).
- Model: google/gemma-4-31B-it:h100-96k-hires-out8k-no-spec.

## 8. Remaining failures by type

| Type | Count | Example input |
|---|---|---|
| drift: asked a disambiguation question where the tool was expected to run | 11 | Shah ko email likho 50 biscuit chahiye |
| bug: HTTP 404 'Product not found' for a SKU that does not exist (error instead of a chat reply) | 4 | set aliases for QA-TEST-1: qa soap, test sabun |
| drift: answered through a different tool than intended | 2 | nudge Abhi |

Other observations:

- 44 replies are `partly` grounded by the automated check, nearly all of them list rows (pending orders, top customers, vendor balances, reorder cost lines) whose figures are not in the captured tool summary.
- The 4 bug rows are requests that name SKUs that do not exist (QA-TEST-1, QA-TEST-4); the API returns HTTP 404 "Product not found" instead of a chat reply. Other requests naming unknown SKUs got a normal "not found" reply.
- When a vendor link already exists, `link_vendor_sku` requests are answered with "I can't do that yet, so nothing was changed" instead of saying the link is already there (3 requests).

## 9. Production safety confirmation

- Owner language before the run: `hinglish`. After the run (after `/language hinglish` then `/language auto`): `hinglish`.
- Production data compared with the pre-run baseline: SKU count 242 unchanged, active SKUs 223 unchanged, stock of all SKUs unchanged, BISCUIT aliases 15 unchanged, all prices unchanged.
- New activity-log rows: 0. New ledger rows: 0. Latest activity and ledger ids identical to the baseline.
- `confirm_action` was never sent; no write was executed.
