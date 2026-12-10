# Evaluation guide

A judge script for the live demo and for a local run. Each step says what to do and what you should see. Examples use the seeded shop. Product names and stock levels come from the seed ([fixtures/expected.md](../fixtures/expected.md)), so they match a fresh seed and can differ on a shop that has taken orders since.

Live demo: [baatkhata.onrender.com](https://baatkhata.onrender.com). Customer counter at `/counter`, owner desk at `/owner`. The demo owner desk needs no PIN. On your own deployment, set `OWNER_PIN` and enter it at `/owner`.

## 1. Offline proof (no keys, about a minute)

```bash
npm ci
npx tsc --noEmit
npx vitest run
```

Expected: no type errors, then `Test Files` and `Tests` lines that report every file and test as passed, with none failed. Tests run in an in-memory PGlite Postgres with SIE mocked. They cover matching, stock rules, multilingual replies, owner guardrails, ledgers, connectors and the daily brief.

## 2. Counter, five demo cases

Open `/counter`, sign up with an email and password, and pick a default chat language. Each case below has one send.

| # | Send | Expect |
| --- | --- | --- |
| 1 Hinglish text | Text from `fixtures/case-01.txt`: `2 colgate lal, 1 atta 5kg` | Two lines matched (COLGATE-RED, ATTA-5), both `accept`. The reply states quantities, prices and a total. It then asks pay at counter or contactless. Choose counter and the order becomes `held_for_counter`. |
| 2 Voice, messy name | Upload `fixtures/case-02.wav` in the audio input | The transcript is shown, then "Maggi 12 wala box" resolves to MAGGI-12 with `match_confidence` of 0.75 or more. |
| 3 Photo, unclear item | Upload `fixtures/case-03.jpg` in the image input | One line is only "oil". The shop has two oils, so the reply asks which one and names no winner. Stock for that line is unchanged. |
| 4 Rule hold | Text from `fixtures/case-04.txt`: `10 toor dal, 1 chawal 1kg` | Toor dal has 4 on hand: `part_fill`, and the reply states requested and fulfilled quantities. Rice with 0 on hand: `hold`, and the reply says it is out. Held lines add nothing to the total. |
| 5 Shelf | In `/owner`, open Stock > Shelf | Low-stock SKUs show a reorder draft with days of cover, suggested quantity and confidence. A SKU with thin history (SOAP-LUX, 2 of 7 days) stays `pending_owner` even when autonomy is on. |

Open `/orders/<id>` (the link on the order) to see the transcript, the lines and the JSON payload for each case.

Replay the same five cases against a seeded database and live SIE:

```bash
npm run seed
npm run cases
```

`scripts/run-cases.ts` prints a JSON result per case and exits non-zero if any case fails. It needs `DATABASE_URL` and `SIE_API_KEY`.

## 3. Languages

Send each line as a new message and check that the reply comes back in the same language.

| Language | Example |
| --- | --- |
| Hinglish | `2 maggi aur 1 kg chini chahiye` |
| Kanglish | `ondu kg sakkare kodi` |
| Kannada | `ಒಂದು ಕೆಜಿ ಸಕ್ಕರೆ ಕೊಡಿ` |
| Tamil | `ஒரு கிலோ சர்க்கரை வேணும்` |
| Telugu | `ఒక కిలో చక్కెర కావాలి` |
| Malayalam | `ഒരു കിലോ പഞ്ചസാര വേണം` |

Expected: sugar is matched through the native-script aliases written at seed time. Native-script lines that rules cannot read go to Gemma, so these steps need a live SIE key. Reply wording for the non-English languages has not had a native-speaker review.

## 4. Counter questions (no cart change)

| Send | Expect |
| --- | --- |
| `maggi hai kya?` | Stock and price from the database, then "Order mein add karun?". Reply `haan` to add one. |
| `unobtainium hai kya?` | Not in the list. The order is untouched. |
| `mera order kahan hai?` | Your latest order only. Another customer never sees your order. |
| `2 maggi aur dove hai kya?` | Two Maggi are added, and the Dove answer is appended to the reply. |

## 5. Owner AI

Open `/owner`. The AI chat is under the chat view. Try these in order.

| Ask | Expect |
| --- | --- |
| `aaj ki sales` | An instant answer (tier 1, no model call) from `sales_daily` and orders. |
| `kitna udhaar baaki hai` | Total credit owed from `customer_ledger`, answered instantly. |
| `which items are low on stock` | The stock alert list. |
| `this week vs last week` | A range-based comparison. Dates are computed in code, Monday to Sunday. |
| `set Maggi price to 50` | A proposal and a Confirm button. Nothing changes until you confirm. Confirm, then ask for undo to reverse it. |
| `restock Maggi 12` | A pending restock plan. Confirm to write a `stock_ledger` row. |
| `draft email to my vendor for dal` | A purchase-order draft. Sending needs a confirm and a configured mail provider. |

Under Owner > Channels > Health, the warm-up card and the AI routing counts (how many questions were tier 1 and how many went to the model) show the speed path at work.

## 6. Safety checks

- Open `/owner` in a private window without the owner session (on a deployment with `OWNER_PIN` set). `GET /api/products` and the other owner routes return 401.
- Owner tools cannot be reached from the counter. The counter route has no tool list, and `lib/counter-guardrails.ts` plus its tests (`tests/counter-guardrails.test.ts`) enforce that owner-only modules are never imported there. A message such as `adjust_stock Maggi 100` is read as an order phrase, not a command.
- In `/api/messages?audience=customer` the `guard_verdict` field shows what the guard model said for each reply.
- Open Owner > Customers > Udhaar. Entries only add. A correction is a new entry, never an edit.

## 7. Connectors and daily brief

- Owner > Connectors: download the product template, import a small file (preview first, then confirm), export stock to xlsx, and download Tally XML.
- Owner > Channels: set the brief time and press Preview. The text is built from the database with no model. Send now needs a Telegram or WhatsApp channel.

## Judging map

| Judging need | Step above | Code |
| --- | --- | --- |
| Three input formats | 2 (text, voice, photo) | `lib/agent/read.ts` |
| Two or more languages | 2, 3 | `lib/languages.ts`, `lib/reply-templates.ts` |
| Structured records | `/orders/<id>` JSON | `lib/agent/extract.ts` |
| Messy match with confidence | 2 case 2 | `lib/agent/match.ts` |
| Asks instead of guessing | 2 case 3 | `lib/agent/match.ts` |
| Holds back by a rule | 2 case 4 | `lib/rules/stock.ts` |
| Guard model | 6 | `lib/agent/reply.ts` |
| Human approves money | 5 | `lib/owner-assistant-actions.ts` |
| Proof | 1 and `npm run cases` | `tests/`, `scripts/run-cases.ts` |

## Live Owner AI results

Results from running every owner question against the live deployment are in [system-evaluation.md](system-evaluation.md). The questions, answers and grounding data are in [questions-grounded-answers.md](questions-grounded-answers.md).

## What is not covered offline

CI mocks SIE. Whether a given model id answers on your SIE account, and how well Whisper turbo reads Kannada or Tamil audio, can only be checked live. Run `npm run doctor:sie` first to see which configured models SIE serves.
