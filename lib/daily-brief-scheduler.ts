/**
 * In-process daily brief scheduler. Started from instrumentation.ts (never in tests or during `next build`).
 *
 * Once a minute it looks at every shop whose brief is enabled. When the Asia/Kolkata clock has reached the shop's
 * send time and today has no log row yet, it CLAIMS the day by inserting into shop_daily_brief_log
 * (primary key shop_id + brief_day) and only the instance whose insert returned a row sends. The claim happens
 * before the send, so restarts and several instances send at most once per shop per Kolkata day.
 *
 * Failure policy: a failed send is recorded (status 'failed', error) and re-claimed by a later tick, at least
 * RETRY_AFTER_MINUTES apart, up to MAX_ATTEMPTS attempts in total for that day. A row stuck in 'sending' (the
 * process died mid-send) is NOT retried, because the message may already have gone out; at most once wins.
 * A shop with no channel gets one 'no_channel' row and no send; it is claimed again only once a channel exists.
 * The tick never throws.
 */
import { sendDailySummary, summaryChannelGap } from "./daily-summary";
import { DEFAULT_BRIEF_TIME } from "./daily-brief-settings";
import { getPool } from "./db";
import { shopCalendarDay } from "./shop-time";

export const TICK_MS = 60_000;
export const MAX_ATTEMPTS = 3;
export const RETRY_AFTER_MINUTES = 5;
const SHOP_TZ = "Asia/Kolkata";

/** Current Asia/Kolkata clock as HH:MM (24 hour). */
export function shopClock(now: Date): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: SHOP_TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now);
}

/** True when the shop clock has reached sendTime ("HH:MM"). Resets at shop midnight because the clock does. */
export function isDue(now: Date, sendTime: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(sendTime) && shopClock(now) >= sendTime;
}

type Queryable = { query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }> };

/**
 * Atomically take the right to send the brief for (shop, day). Returns true for exactly one caller.
 * A fresh day is inserted; an existing 'failed' row (attempts left, retry delay passed) or 'no_channel' row is re-claimed.
 */
export async function claim(db: Queryable, shopId: string, day: string): Promise<boolean> {
  const result = await db.query(
    `INSERT INTO shop_daily_brief_log (shop_id, brief_day, status, attempts)
     VALUES ($1, $2::date, 'sending', 1)
     ON CONFLICT (shop_id, brief_day) DO UPDATE
       SET status = 'sending', attempts = shop_daily_brief_log.attempts + 1, claimed_at = now(), error = NULL
       WHERE (shop_daily_brief_log.status = 'failed' AND shop_daily_brief_log.attempts < $3
              AND shop_daily_brief_log.claimed_at <= now() - make_interval(mins => $4::int))
          OR shop_daily_brief_log.status = 'no_channel'
     RETURNING attempts`,
    [shopId, day, MAX_ATTEMPTS, RETRY_AFTER_MINUTES],
  );
  return result.rows.length > 0;
}

/** Record that the shop has no channel, once. Never overwrites an existing row. */
export async function recordNoChannel(db: Queryable, shopId: string, day: string): Promise<void> {
  await db.query(
    `INSERT INTO shop_daily_brief_log (shop_id, brief_day, status) VALUES ($1, $2::date, 'no_channel')
     ON CONFLICT (shop_id, brief_day) DO NOTHING`,
    [shopId, day],
  );
}

async function finish(db: Queryable, shopId: string, day: string, status: "sent" | "failed", channel: string | null, error: string | null) {
  await db.query(
    `UPDATE shop_daily_brief_log
     SET status = $3, channel = $4, error = $5, sent_at = CASE WHEN $3 = 'sent' THEN now() ELSE NULL END
     WHERE shop_id = $1 AND brief_day = $2::date`,
    [shopId, day, status, channel, error],
  );
}

export type SchedulerDeps = {
  db: Queryable;
  now: () => Date;
  /** Shops with the brief enabled, with their send time. */
  shops: () => Promise<Array<{ shop_id: string; send_time: string }>>;
  gap: (shopId: string) => Promise<string | null>;
  send: (shopId: string) => Promise<{ channel: string }>;
  log: (line: string) => void;
};

async function enabledShops(): Promise<Array<{ shop_id: string; send_time: string }>> {
  const only = process.env.NEXT_PUBLIC_SHOP_ID?.trim();
  const result = await getPool().query(
    `SELECT s.id AS shop_id, coalesce(b.send_time, $1) AS send_time
     FROM shops s LEFT JOIN shop_daily_brief_settings b ON b.shop_id = s.id
     WHERE coalesce(b.enabled, true) AND ($2::text = '' OR s.id::text = $2)`,
    [DEFAULT_BRIEF_TIME, only ?? ""],
  );
  return result.rows.map((row) => ({ shop_id: String(row.shop_id), send_time: String(row.send_time) }));
}

export function defaultDeps(): SchedulerDeps {
  return {
    db: getPool(),
    now: () => new Date(),
    shops: enabledShops,
    gap: summaryChannelGap,
    send: (shopId) => sendDailySummary(shopId),
    log: (line) => console.log(line),
  };
}

/** One pass over all shops. Returns the shop ids a brief was sent to. Never throws. */
export async function tick(deps: SchedulerDeps = defaultDeps()): Promise<string[]> {
  const sent: string[] = [];
  try {
    const now = deps.now();
    const day = shopCalendarDay(now);
    for (const shop of await deps.shops()) {
      try {
        if (!isDue(now, shop.send_time)) continue;
        const gap = await deps.gap(shop.shop_id);
        if (gap) {
          await recordNoChannel(deps.db, shop.shop_id, day);
          continue;
        }
        if (!(await claim(deps.db, shop.shop_id, day))) continue;
        try {
          const result = await deps.send(shop.shop_id);
          await finish(deps.db, shop.shop_id, day, "sent", result.channel, null);
          sent.push(shop.shop_id);
          deps.log(`daily brief: sent ${shop.shop_id} ${day}`);
        } catch (err) {
          const message = (err instanceof Error ? err.message : "send failed").slice(0, 300);
          await finish(deps.db, shop.shop_id, day, "failed", null, message);
          deps.log(`daily brief: failed ${shop.shop_id} ${day}`);
        }
      } catch {
        // one shop must not stop the others
      }
    }
  } catch {
    // best effort
  }
  return sent;
}

export function schedulerEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.NODE_ENV === "test" || env.VITEST) return false;
  if (env.NEXT_PHASE === "phase-production-build") return false;
  if (env.DAILY_BRIEF_SCHEDULER?.trim() === "0") return false;
  return Boolean(env.DATABASE_URL?.trim());
}

/** Start the minute timer. Returns a stop function. The timer is unref'd so it never keeps the process alive. */
export function startDailyBriefScheduler(env: NodeJS.ProcessEnv = process.env, deps?: SchedulerDeps): () => void {
  if (!schedulerEnabled(env)) return () => {};
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    void tick(deps ?? defaultDeps()).finally(() => {
      running = false;
    });
  }, TICK_MS);
  timer.unref();
  return () => clearInterval(timer);
}
