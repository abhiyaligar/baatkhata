/** Per-shop daily brief settings and the last send record. Table shapes: db/migrations/026_daily_brief.sql. */
import { getPool } from "./db";
import { HttpError } from "./http-error";

export const DEFAULT_BRIEF_TIME = "08:00";
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type BriefSettings = { enabled: boolean; send_time: string };
export type BriefLastSend = {
  brief_day: string;
  status: string;
  channel: string | null;
  error: string | null;
  sent_at: string | null;
} | null;

export function parseSendTime(value: unknown): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (!TIME_RE.test(text)) throw new HttpError(400, "send_time must be HH:MM in 24-hour time, for example 08:00");
  return text;
}

function assertShop(shopId: string): void {
  if (!UUID_RE.test(shopId)) throw new HttpError(400, "shop_id must be a uuid");
}

export async function getBriefSettings(shopId: string): Promise<BriefSettings> {
  assertShop(shopId);
  const result = await getPool().query(`SELECT enabled, send_time FROM shop_daily_brief_settings WHERE shop_id = $1`, [shopId]);
  const row = result.rows[0];
  return row ? { enabled: row.enabled === true, send_time: String(row.send_time) } : { enabled: true, send_time: DEFAULT_BRIEF_TIME };
}

export async function saveBriefSettings(shopId: string, body: Record<string, unknown>): Promise<BriefSettings> {
  assertShop(shopId);
  const current = await getBriefSettings(shopId);
  if (body.enabled !== undefined && typeof body.enabled !== "boolean") throw new HttpError(400, "enabled must be true or false");
  const enabled = typeof body.enabled === "boolean" ? body.enabled : current.enabled;
  const sendTime = body.send_time !== undefined ? parseSendTime(body.send_time) : current.send_time;
  const shop = await getPool().query(`SELECT 1 FROM shops WHERE id = $1`, [shopId]);
  if (shop.rows.length === 0) throw new HttpError(404, "Shop not found");
  await getPool().query(
    `INSERT INTO shop_daily_brief_settings (shop_id, enabled, send_time) VALUES ($1, $2, $3)
     ON CONFLICT (shop_id) DO UPDATE SET enabled = EXCLUDED.enabled, send_time = EXCLUDED.send_time, updated_at = now()`,
    [shopId, enabled, sendTime],
  );
  return { enabled, send_time: sendTime };
}

export async function getLastBriefSend(shopId: string): Promise<BriefLastSend> {
  assertShop(shopId);
  const result = await getPool().query(
    `SELECT to_char(brief_day, 'YYYY-MM-DD') AS brief_day, status, channel, error, sent_at
     FROM shop_daily_brief_log WHERE shop_id = $1 ORDER BY brief_day DESC LIMIT 1`,
    [shopId],
  );
  const row = result.rows[0];
  if (!row) return null;
  const sent = row.sent_at;
  return {
    brief_day: String(row.brief_day),
    status: String(row.status),
    channel: row.channel ? String(row.channel) : null,
    error: row.error ? String(row.error) : null,
    sent_at: sent instanceof Date ? sent.toISOString() : sent ? String(sent) : null,
  };
}
