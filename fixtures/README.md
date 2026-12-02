# Fixtures

`scripts/run-cases.ts` replays these files against the external database. Do not put secrets here.

## case-01.txt

Hinglish text. The file body is:

```
2 colgate lal, 1 atta 5kg
```

Every line should match one in-stock SKU. The agent asks counter versus contactless. After the script answers `counter`, the order status is `held_for_counter`.

## case-02.wav

Hindi/Hinglish voice note saying Maggi 12 wala box. Generated with `espeak-ng` for the demo; replace with a real phone recording if Whisper needs it.

The matched SKU is the one whose alias is that phrase. `raw_text` on the order is the Whisper transcript, not this hint.

## case-03.jpg

Photo of a short list. One line is only the word oil. The catalogue has two oils. The decision on that line is `ask`. The message asks which oil and does not name a winner. Stock does not change for that line.

## expected.md

SKU ids and decisions for `scripts/run-cases.ts`.

## case-04.txt

Text. The file body is:

```
10 toor dal, 1 chawal 1kg
```

One line asks for more than `on_hand` while `on_hand` is still above 0, so that line is `part_fill`. The message states the requested qty and the fulfilled qty. The other line has `on_hand` 0, so it is `hold`, and the message says it is out of stock. The held line adds nothing to the total and nothing to the stock ledger.
