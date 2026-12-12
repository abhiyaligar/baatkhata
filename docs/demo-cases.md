# Demo cases

Five fixtures live in `fixtures/` once implementation starts. `scripts/run-cases.ts` replays them against the external database URL and writes the message and JSON for each. That output is the proof. The UI must be able to show the same orders.

Seed data requirements are in [database-schema.md](database-schema.md).

## Case 1 — Hinglish text, happy path

- Format: text. Language: Hinglish.
- Every line matches one SKU and is in stock.
- Agent asks counter versus contactless.
- After the script answers `counter`, status is `held_for_counter`.
- JSON lines are `accept`. The message total equals `total_paise`.
- Stock ledger has a negative delta for each line.

## Case 2 — Hindi voice, messy name

- Format: voice. Language: Hindi.
- The utterance includes a messy name equivalent to "Maggi 12 wala box".
- The matched SKU is the one whose alias is that phrase.
- The line shows `match_confidence` at or above the accept threshold.
- `raw_text` is the Whisper transcript, not the original script hint.

## Case 3 — Photo, ask instead of guessing

- Format: image. A photo of a short handwritten list.
- One line is only "oil". The catalogue has two oils.
- Decision on that line is `ask`. The message asks which oil. It does not name a winner.
- Stock does not change for that line.

## Case 4 — Stock rule

- Format: text.
- One line requests more than `on_hand`, and `on_hand` is greater than 0. Decision `part_fill`. The message states requested qty and fulfilled qty.
- Include a second line whose `on_hand` is 0. Decision `hold`. The message says it is out.
- The order can still be saved. The held line adds nothing to the total and nothing to the ledger.

## Case 5 — Shelf

Run after the catalogue and `sales_daily` are seeded. Do not depend on case 1's stock changes for the toothbrush. Seed that SKU so it is already below safety with 7 observed days.

- Toothbrush (or the named low-stock SKU): a `pending_owner` draft. The script does not confirm it. The explanation includes days of cover and suggested qty.
- Enable autonomy with a cap that covers one cheap in-policy SKU and not an expensive one. Run the shelf check.
- The cheap SKU becomes `auto_created`. An owner message and an `action_log` row exist.
- The thin-history SKU stays `pending_owner` with confidence under 0.70. The log says it was blocked from auto-create.
- Turn autonomy back off at the end of the script so the next run starts from the default.

## Counter question cases

Transcripts covered by `tests/counter-questions.test.ts`. Questions never change the cart, `order_lines`, `products.on_hand` or `stock_ledger`.

1. Stock, then add. Customer: "maggi hai kya?" Counter: "Maggi 12-pack hai, 20 available, ₹48.00. Order mein add karun?" Customer: "haan". The cart shows 1 x Maggi 12-pack.
2. Price. Customer: "maggi kitne ka hai?" Counter gives the price and no offer; a following "haan" still means "anything else?".
3. Out of stock. With Maggi at 0 the answer says it is out of stock and lists in-stock products of the same substitute group. No offer.
4. Unknown product. Customer: "unobtainium hai kya?" Counter: not in the list. No "doosra naam" loop, the order is untouched.
5. Mixed. Customer: "2 maggi aur dove hai kya?" Counter adds 2 Maggi, then answers about Dove in the same reply.
6. Held bill. After the bill is held as cash on delivery, "maggi hai kya?" is answered with no 409, whether or not the old order id is sent.
7. Order status. A customer with two orders asking "mera order kahan hai?" gets the latest one. A second customer asking gets "no order", never the first customer's total.
8. Kannada. "ಮ್ಯಾಗಿ ಇದೆಯಾ?" is answered in Kannada from the same stock and price in the database.

## Pass bar

A case fails if any of these are true:

- The reply language does not match the case language.
- A SKU was chosen below the ask threshold.
- The prose qty, price, or total disagrees with the JSON.
- An outbound message has `blocked = true` and was still treated as the sent reply.
- Stock changed before payment on a case that reached `awaiting_payment_choice`.
- An auto reorder was created while confidence was under 0.70 or the rule was disabled.
- The customer name was invented.

## Files to add during implementation

```
fixtures/case-01.txt
fixtures/case-02.wav
fixtures/case-03.jpg
fixtures/case-04.txt
fixtures/expected.md
scripts/seed.ts
scripts/run-cases.ts
```

`expected.md` states the SKU ids and the decision for each line so the script can assert them. Write it when the seed SKUs are named. Do not hard-code those ids in this doc before the seed exists.
