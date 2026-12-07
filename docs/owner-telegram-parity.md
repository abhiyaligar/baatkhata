# Owner AI: website vs Telegram parity

Both surfaces call the same `runOwnerAssistant`, so every tool, the confirm-then-act rule, the owner-only guard,
`/language` locking and the SIE-only models are shared. This page covers what sits around that core.

| Feature | Website | Telegram | Action taken |
| --- | --- | --- | --- |
| Ask in text, voice note or photo (create SKU from photo, stock lists) | Yes | Yes | None needed |
| Confirm / Cancel on every write (adjust stock, create PO, approve orders, bulk price) | Confirm and Cancel buttons | Inline Confirm and Cancel buttons, typed "yes" or "no" | None needed |
| `undo_last_change`, `create_purchase_order`, `approve_orders`, instant answers | Via `runOwnerAssistant` | Same function | Checked, reachable, no change |
| `/language` lock and localized replies | Yes | Yes, handled inside `runOwnerAssistant` | None needed. New fixed replies follow the lock (`lib/owner-telegram-text.ts`) |
| Export (stock, sales, udhaar, vendor dues, orders, Tally) | Signed 10 minute download link | Link only, which was a relative path and not usable | Added: the file is sent with `sendDocument` (up to 50 MB). Falls back to a full signed link if the file is too big or Telegram refuses it |
| Import products from CSV or XLSX | Connectors panel: preview, then confirm | Not available | Added: send a .csv or .xlsx as a document. Bot shows a preview (new, updated, unchanged, problem rows, samples) with Confirm and Cancel. Nothing is written until Confirm. On Confirm the file is read again and re-planned, and the import is refused if the plan no longer matches the preview. PDFs and other types get a friendly message. Limits: 5 MB and 5000 rows (import limit), 20 MB (Telegram `getFile`) |
| Live progress ("SIE Model is checking sales...") | Streamed status line | Typing indicator only | Added: one status message, edited as the stage changes, deleted before the reply. Any send, edit or delete failure is ignored and the reply still goes out |
| Quick chip: What's low? | Chip | None | Added `/low`, same fixed prompt as the chip |
| Quick chip: Draft PO | Chip | None | Added `/po`, same prompt (reply ends in a Confirm if a PO is proposed) |
| Quick chip: Profit | Chip | None | Added `/profit` |
| Quick chip: Udhaar | Chip | None | Added `/udhaar` |
| Other chips (top customers, slow movers, payables, best margin, clearance, price suggestion, sales by hour, stock Excel, send summary) | Chips | Ask in plain words | Left as is, see below |
| Tools panel (what the AI can do) | Sidebar groups | None | Added `/tools`, built from the same `OWNER_TOOL_GROUPS` list |
| Scheduled panel (daily brief channel, time, last send) | Sidebar, from `/api/owner/daily-brief` | None | Added `/scheduled` (read only) using the same data sources |
| Undo last catalogue change | Say "undo" | Say "undo" | Added `/undo`. It asks Confirm first, then runs the same `undo_last_change` tool |
| Command menu in Telegram | n/a | Owner bot had no menu | `setMyCommands` now runs on Connect for the owner bot. `/help` lists every command (`OWNER_BOT_COMMANDS` in `lib/telegram-connect.ts`) |
| Daily brief on demand and channel link | Settings | `/brief`, `/link` | Already present |

## Left out, with reasons

- Resizable sidebar, Context panel layout, recent chats list and favorites pinning: screen layout features with no meaning in a chat app.
- Chips beyond the four above: Telegram has no chip bar, and the model already answers these in plain words. The command menu is kept short on purpose.
- Warmup status in the Scheduled view: it is a server health detail, not a shop schedule, so `/scheduled` shows only the brief and reminders.
- Udhaar file import and other Connectors imports (udhaar, vendors): only the product import was requested. The same document flow can be extended later.
- Column mapping for imports with unusual headers: the website lets the owner map columns. On Telegram the bot lists the missing required columns and asks for a corrected file.
- Tool descriptions in `/tools` are English, as in the website panel. Only the heading and the fixed replies are localized (Hindi, Kannada and the mixed Latin forms; other languages fall back to English, like the existing fixed owner messages).
- Files over 5 MB for import, or over 50 MB for export: refused or sent as a link, because of the import limit and Telegram's upload limit.
