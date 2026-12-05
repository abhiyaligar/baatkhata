# Product decisions

These are locked. A later session may change one if the user asks. Until then, do not swap the stack, the shop type, or the scope.

## Product

- One kirana. Customers are B2C. The owner restocks from a supplier. That is the B2B side. Do not also build a distributor desk or an insurance claim agent.
- Working name: **BaatKhata**. The repo stays `infrathon` until the user renames it.
- Languages: the 22 scheduled languages of India, plus the Latin-script mixes shopkeepers receive (Hinglish, Kanglish, Telgish, Malayalish, Tanglish, Kokanish, and the other `*lish` forms). Hindi and Hinglish stay the owner’s default.
- Inputs: text, voice, photo. PDF is not required.
- Pay-at-counter versus contactless is the last question, after matching and stock.
- No promotions. No real payment capture. Contactless is a mock `upi://pay` link.
- WhatsApp in the demo is an in-app thread plus a `wa.me` link. Live Telegram and WhatsApp Cloud API webhooks can also deliver customer lists into the same order agent. The owner can point owner notes at WhatsApp or Telegram. Those bot tokens live in the server environment and are not stored in Postgres.

## How work is done

- Coding runs on a Cursor Cloud Agent using a Grok model, on the Premium weekly usage pool.
- GitHub is already connected. The agent uses its own branch and a pull request.
- Do not install the app toolchain on Windows as the main plan.
- Do not use Docker Cloud Sandboxes or Render Sandboxes.

## Runtime

- One Next.js app, shipped as a Docker image.
- Host: Render web service, Ohio, plan `0.5c-512mb` (paid — no free-plan spin-down).
- Files: 1 GB persistent disk at `/var/data/uploads` on that service.
- Database: Render Postgres named `baatkhata`, Ohio, PostgreSQL 18 on the live Blueprint, plan `0.1c-256mb`, 5 GB storage on the live service.
- Staging: manual PR preview environments via Blueprint `previews.generation: manual` (see [infrastructure.md](infrastructure.md)), not a second always-on service.
- Vectors: pgvector on that database. No Pinecone, no Supabase.
- Models: SIE Serverless only. No OpenAI or Anthropic key for the app.
- Customer accounts: email + password (session cookie). Password reset uses an emailed one-time code (15 minutes, single use; changed from email + contact number after the owner test found it guessable). Optional email receipts after payment choice and password-change notices when `MAIL_FROM` + Resend/SendGrid are set (soft-fail otherwise). One seeded shop. Judges open `/orders/:id` by UUID. Owner desk stays PIN-only (`OWNER_PIN`), separate from customer auth.

## Behaviour numbers

Starting points, to be tuned on the seed catalogue before the demo. Keep them in one config module.

- Accept a match when the top rerank score is at least **0.75** and at least **0.12** above second place.
- Ask which SKU when two candidates are both at least **0.55** and closer than **0.12**.
- No match when the top score is under **0.55**.
- Reorder confidence = observed sales days / 7. Below **0.70**, draft only. Never auto-create.
- Autonomy default: **off**.

## Allowed to change later without a new product

- The display name.
- Exact match thresholds, after the seed catalogue is embedded.
- The OCR model, if handwritten Hindi comes back empty. The swap is documented in [agent-pipeline.md](agent-pipeline.md).
- The embed or rerank model id, if Hindi aliases rank poorly. Same file, one-line swap.
- Disk size upward, if the create form's minimum is above 1 GB.
