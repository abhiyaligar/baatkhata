# Expected outcomes for `scripts/run-cases.ts`

Shop id: `11111111-1111-4111-8111-111111111111`

| SKU | Product id | Notes |
| --- | --- | --- |
| MAGGI-12 | `33333333-3333-4333-8333-333333333301` | Alias includes Maggi 12 wala box; group noodles |
| COLGATE-RED | `33333333-3333-4333-8333-333333333302` | Alias colgate lal; group toothpaste |
| ATTA-5 | `33333333-3333-4333-8333-333333333303` | Aashirvaad Atta 5kg; group atta |
| OIL-SUN | `33333333-3333-4333-8333-333333333304` | Fortune sunflower; shares vague oil |
| OIL-MUST | `33333333-3333-4333-8333-333333333305` | Engine mustard; shares vague oil |
| BRUSH | `33333333-3333-4333-8333-333333333306` | Colgate Soft Toothbrush; below safety |
| RICE-1 | `33333333-3333-4333-8333-333333333307` | India Gate rice; on_hand 0; group rice |
| DAL-1 | `33333333-3333-4333-8333-333333333308` | Tata Sampann Toor Dal; on_hand 4 |
| BISCUIT | `33333333-3333-4333-8333-333333333309` | Parle-G; cheap, 7 observed days |
| SOAP-LUX | `33333333-3333-4333-8333-33333333330a` | Thin history, confidence 2/7 |
| MILK-1L | `33333333-3333-4333-8333-33333333330b` | Amul Taaza; group milk |
| RICE-DAAWAT | `33333333-3333-4333-8333-33333333330c` | In-stock rice substitute |
| BRUSH-ORALB | `33333333-3333-4333-8333-33333333330d` | In-stock brush substitute |
| ATTA-FORTUNE | `33333333-3333-4333-8333-33333333330e` | Fortune atta alternate |
| SOAP-DOVE | `33333333-3333-4333-8333-33333333330f` | Dove soap alternate |
| MILK-MD | `33333333-3333-4333-8333-333333333310` | Mother Dairy alternate |
| BISCUIT-GD | `33333333-3333-4333-8333-333333333311` | Britannia Good Day alternate |
| NOODLES-YIPPEE | `33333333-3333-4333-8333-333333333312` | Yippee noodles alternate |
| DAL-MTR | `33333333-3333-4333-8333-333333333313` | MTR dal alternate |
| SUGAR-1 | `33333333-3333-4333-8333-333333333314` | Madhur sugar; chini/sakkare aliases |
| TEA-TATA | `33333333-3333-4333-8333-333333333315` | Tata Tea; chai/chaha aliases |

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

Hold reply may also name the in-stock rice substitute (Daawat).

## Case 5 — shelf

Run `POST /api/reorders/run` after seed (do not depend on case 1 stock for BRUSH).

| SKU | Expected draft status |
| --- | --- |
| BRUSH | `pending_owner` (below safety, confidence 1) |
| BISCUIT | `auto_created` when autonomy is enabled with a cap that covers one biscuit line and not expensive SKUs |
| SOAP-LUX | stays `pending_owner` (confidence under 0.70); log blocked from auto-create |

Turn autonomy off again at the end of the script.
