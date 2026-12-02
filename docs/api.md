# API

All routes are Next.js route handlers on the same origin. Responses are JSON. Errors use `{ "error": string }` and the status codes in [backend-architecture.md](backend-architecture.md).

Prices in JSON are integers in paise, plus a display string the UI may ignore.

## POST /api/inbound

`multipart/form-data`.

| Field | Required | Notes |
| --- | --- | --- |
| shop_id | yes | Seeded shop. |
| text | no | Typed list. |
| audio | no | Voice file. |
| image | no | Chit photo. |
| order_id | no | Set when the customer is answering a question on an existing order. |

Exactly one of `text`, `audio`, or `image` is required.

Response:

```json
{
  "order_id": "uuid",
  "status": "awaiting_payment_choice",
  "language": "hinglish",
  "message": "string shown in the thread",
  "blocked": false,
  "order": {}
}
```

`order` is the same object as `GET /api/orders/:id`.

## POST /api/orders/:id/payment

```json
{ "method": "counter" }
```

`method` is `counter` or `upi`.

Response: the order, the confirmation message, and any new reorder drafts.

## GET /api/orders/:id

```json
{
  "id": "uuid",
  "status": "held_for_counter",
  "pay_method": "counter",
  "language": "hi",
  "raw_text": "string",
  "upload_path": "voice/case-02.wav",
  "subtotal_paise": 4800,
  "total_paise": 4800,
  "upi_link": null,
  "lines": [
    {
      "raw_phrase": "Maggi 12 wala box",
      "sku": "MAGGI-12",
      "qty": 1,
      "fulfilled_qty": 1,
      "price_paise": 4800,
      "line_total_paise": 4800,
      "match_confidence": 0.91,
      "match_reason": "alias Maggi 12 wala box",
      "decision": "accept"
    }
  ]
}
```

## GET /api/messages?shop_id=&audience=customer|owner

Newest last. Each item:

```json
{
  "id": "uuid",
  "direction": "out",
  "audience": "customer",
  "body": "string",
  "blocked": false,
  "payload": {},
  "order_id": "uuid",
  "reorder_id": null,
  "created_at": "2026-12-02T00:00:00.000Z"
}
```

`payload` is the JSON saved with that message. The case view shows `body` and `payload` side by side.

## GET /api/shop

Shop name, owner language, and products: sku, name, aliases, unit, `price_paise`, `on_hand`, `safety_days`. No embeddings in this response.

## POST /api/reorders/run

Body: `{ "shop_id": "uuid" }`.

Response: the current drafts after recomputation.

## POST /api/reorders/:id/confirm

## POST /api/reorders/:id/reject

Empty body. Response is the draft plus the owner message.

## GET /api/reorders?shop_id=

Drafts with `explanation`, `confidence`, `suggested_qty`, `status`, sku, and line cost in paise.

## PUT /api/autonomy

```json
{
  "shop_id": "uuid",
  "enabled": false,
  "supplier_id": null,
  "max_paise": 20000,
  "min_confidence": 0.9
}
```

Updates the seeded rule. Default remains off until the owner enables it. The shelf demo turns it on only for the cheap-SKU case, then the case script can turn it off again.

## Health

`GET /api/health` returns `{ "ok": true }` without calling SIE. Render's health check can use it.
