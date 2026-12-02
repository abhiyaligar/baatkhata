# PRD

## Problem

A kirana shopkeeper receives shopping lists as texts, voice notes, and photos of handwritten chits, in Hindi, Hinglish, and the other scheduled Indian languages and their Latin mixes. They retype every line into a bill, match nicknames to products from memory, and guess at night what to reorder. The rules (what is in stock, what a messy name means, when to hold an order) live in their head.

## Users

- **Customer.** Sends a list. Gets a reply in their language with lines, prices, a total, and one question when something is unclear. They do not get a charged payment.
- **Owner.** Sees stock, the reason for a restock draft, and says yes or no. They can allow small, confident reorders to be created without a tap. They still get told.

There is one seeded shop in the demo. There is no signup.

## Jobs

### Counter

1. Accept a list as text, a voice file, or a photo.
2. Detect the language from the script and distinctive words, then read the list.
3. Turn it into typed lines: phrase, quantity, unit. Extract a customer name only if one was said.
4. Match each phrase to a catalogue SKU and show confidence. If two SKUs are too close, ask. If none is close enough, say so.
5. Apply stock. Accept, part-fill, or hold the line, and explain why.
6. Ask whether they will pay at the counter or contactless.
7. Save a structured order and the outbound message. Counter payment is `held_for_counter`. Contactless is `upi_draft` plus a mock UPI link. Neither status means paid.

### Shelf

1. After an order changes stock, recompute days of cover.
2. When cover is below lead time plus safety days, draft a supplier order with the quantity, the confidence, and a plain-language reason.
3. Default: wait for the owner.
4. If an autonomy rule allows that supplier, that rupee cap, and that confidence, create the order and still notify the owner.
5. Never auto-create a new SKU, a low-confidence SKU, or a line over the cap.

## Success for the hackathon

The five cases in [demo-cases.md](demo-cases.md) pass. Each case shows the message and JSON. Stock before and after is visible. One reorder is blocked. The README can explain the gap versus Khatabook, Vyapar, and WhatsApp Business.

## Out of scope

- Promotions and discounts.
- A real payment gateway, card charge, or live UPI collection.
- The WhatsApp Business inbox as a replacement for the in-app customer thread. Owner notes can be sent through a configured WhatsApp or Telegram bot. Customer lists still arrive in the app. A `wa.me` link can open the same text on a phone.
- Multiple shops, staff logins, GST filing, delivery tracking.
- A general chatbot. If the message is not a shopping list or an answer to the agent's question, the agent asks for a list. It does not chat.

## Closest products

Khatabook and Vyapar bill and track stock from a form. WhatsApp Business shows a catalog. BaatKhata reads a voice note or a photo of a chit, scores a messy name, and drafts the restock the owner approves.

## README opener (copy when the README is written)

- Workflow: the shopkeeper retypes WhatsApp lists and guesses the night reorder.
- Input: text, a voice note, and a photo, in the scheduled Indian languages and their Latin mixes. Hindi and Hinglish remain the owner default.
- Action: a held counter order or a UPI draft, plus a restock draft or an auto PO inside the owner's cap.
- Proof: `scripts/run-cases.ts` on the five fixtures. JSON matches the message. The stock ledger shows the delta. One reorder is blocked.
