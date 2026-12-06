# Scheduled jobs and Telegram delivery

## What runs on its own

| Job | Trigger | Notes |
| --- | --- | --- |
| Daily brief | `lib/daily-brief-scheduler.ts`, started from `instrumentation.ts`. Ticks every 60 seconds. | Sends once per shop per India day, at the shop's send time (default 08:00). The day is claimed in `shop_daily_brief_log` before sending, so restarts never double send. A failed send is retried at least 5 minutes later, up to 3 attempts. |
| Keep warm | Same process, see the Scheduled panel in Owner chat. | Only keeps the app awake. |

Nothing else is automatic. Udhaar reminders are owner-triggered only (`sendReminderNow`, from the owner desk or Owner AI). The Render plan is paid and does not spin down, so the in-process timer keeps running and `render.yaml` has no cron entry.

## What blocked Telegram delivery

The owner chat id comes from the owner bot (`@baatkhataownerbot`). A chat id only works with the token of the bot the person talked to. The brief and owner notes were sent with the customer bot token, so Telegram rejected them. Also, unlocking the owner bot did not save a channel, so Health showed "no channel" and the scheduler logged `no_channel`.

## What changed

- `shop_channels.telegram_bot` (`user` or `owner`, migration 033). Old rows stay `user` and keep using the customer bot.
- `lib/owner-channel-send.ts` sends with the owner bot token when `telegram_bot = 'owner'`. The daily brief, owner notes and the channel probe use it. The gap messages check the matching bot token.
- A successful owner bot unlock links this chat automatically when the shop has no channel (or a Telegram channel without a chat id). It never overwrites an existing channel.
- Owner bot commands: `/brief` sends today's brief now and says whether it went out. `/link` then `/link yes` moves the brief to the current chat.
- Owner > Channels > Daily brief has a "Send test brief now" button (`POST /api/owner/daily-brief/send-now`, owner session only).

## Optional backup trigger

The built-in scheduler is enough on the paid plan. If you want an external trigger as well, schedule this from any cron service:

```bash
curl -fsS -X POST https://baatkhata.onrender.com/api/cron/daily-summary \
  -H "Authorization: Bearer $CRON_SECRET"
```

The cron route sends through the same path but does not write `shop_daily_brief_log`, so it does not take part in the once-a-day claim. Use it in place of the built-in scheduler (`DAILY_BRIEF_SCHEDULER=0`), or call it only for an extra manual run. See `docs/infrastructure.md`.
