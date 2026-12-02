# Expected outcomes for `scripts/run-cases.ts`

Shop id: `11111111-1111-4111-8111-111111111111`

| SKU | Product id | Notes |
| --- | --- | --- |
| MAGGI-12 | `33333333-3333-4333-8333-333333333301` | Alias includes Maggi 12 wala box |
| COLGATE-RED | `33333333-3333-4333-8333-333333333302` | Alias colgate lal |
| ATTA-5 | `33333333-3333-4333-8333-333333333303` | |
| OIL-SUN | `33333333-3333-4333-8333-333333333304` | Shares vague oil |
| OIL-MUST | `33333333-3333-4333-8333-333333333305` | Shares vague oil |
| BRUSH | `33333333-3333-4333-8333-333333333306` | Below safety, 7 observed days |
| RICE-1 | `33333333-3333-4333-8333-333333333307` | on_hand 0 |
| DAL-1 | `33333333-3333-4333-8333-333333333308` | on_hand 4 |
| BISCUIT | `33333333-3333-4333-8333-333333333309` | Cheap, 7 observed days |
| SOAP-LUX | `33333333-3333-4333-8333-33333333330a` | Thin history, confidence 2/7 |

## Case 1 — `case-01.txt`

Text: `2 colgate lal, 1 atta 5kg` (script supplies customer name Ramesh if needed).

| Phrase | SKU | decision |
| --- | --- | --- |
| colgate lal | COLGATE-RED | accept |
| atta 5kg | ATTA-5 | accept |

After payment `counter`: order status `held_for_counter`. Ledger deltas for both lines.

## Case 2 — `case-02.wav`

Hindi/Hinglish voice of Maggi 12 wala box.

| Phrase (after Whisper) | SKU | decision |
| --- | --- | --- |
| Maggi 12 wala box (or transcript) | MAGGI-12 | accept |

`raw_text` is the Whisper transcript.

## Case 3 — `case-03.jpg`

Photo includes a line that is only `oil`.

| Phrase | SKU | decision |
| --- | --- | --- |
| oil | null | ask |

No stock change for that line. Message asks which oil.

## Case 4 — `case-04.txt`

Text: `10 toor dal, 1 chawal 1kg`.

| Phrase | SKU | decision | fulfilled |
| --- | --- | --- | --- |
| toor dal | DAL-1 | part_fill | 4 |
| chawal 1kg | RICE-1 | hold | 0 |

## Case 5 — shelf

Run `POST /api/reorders/run` after seed (do not depend on case 1 stock for BRUSH).

| SKU | Expected draft status |
| --- | --- |
| BRUSH | `pending_owner` (below safety, confidence 1) |
| BISCUIT | `auto_created` when autonomy is enabled with a cap that covers one biscuit line and not expensive SKUs |
| SOAP-LUX | stays `pending_owner` (confidence under 0.70); log blocked from auto-create |

Turn autonomy off again at the end of the script.
