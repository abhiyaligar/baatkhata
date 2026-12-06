/**
 * Soft doctor/smoke for live bot channels.
 * Never prints secret values — only presence / readiness / webhook URLs.
 *
 * Usage:
 *   OWNER_PIN=… npm run doctor:channels
 *   BASE_URL=https://baatkhata.onrender.com OWNER_PIN=… npm run doctor:channels
 */
const BASE = (process.env.BASE_URL || "https://baatkhata.onrender.com").replace(/\/$/, "");
const SHOP_ID = process.env.NEXT_PUBLIC_SHOP_ID || "11111111-1111-4111-8111-111111111111";
const OWNER_PIN = process.env.OWNER_PIN?.trim() || "";

type Json = Record<string, unknown>;

async function main(): Promise<void> {
  const lines: string[] = [];
  const push = (line: string) => lines.push(line);

  push(`base: ${BASE}`);
  push(`shop_id: ${SHOP_ID}`);
  push(`telegram_webhook: ${BASE}/api/webhooks/telegram`);
  push(`whatsapp_webhook: ${BASE}/api/webhooks/whatsapp`);

  const health = await fetchJson("/api/health");
  push(`health: ${health.ok ? "ok" : `HTTP ${health.status}`}`);

  if (!OWNER_PIN) {
    push("owner: skipped (set OWNER_PIN to probe channels; never commit the value)");
    push("telegram_user_token_local: " + ((process.env.TELEGRAM_USER_BOT_TOKEN ?? process.env.TELEGRAM_BOT_TOKEN)?.trim() ? "set" : "missing (env only; the dashboard may hold one)"));
    push("telegram_owner_token_local: " + (process.env.TELEGRAM_OWNER_BOT_TOKEN?.trim() ? "set" : "missing (env only; the dashboard may hold one)"));
    push("whatsapp_token_local: " + (process.env.WHATSAPP_TOKEN?.trim() ? "set" : "missing (env only; the dashboard may hold one)"));
    console.log(lines.join("\n"));
    process.exit(health.ok ? 0 : 1);
  }

  const login = await fetchJson("/api/owner/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ pin: OWNER_PIN }),
  });
  if (!login.ok) {
    push(`owner_login: HTTP ${login.status}`);
    console.log(lines.join("\n"));
    process.exit(1);
  }
  const cookie = cookieFrom(login.headers.getSetCookie?.() ?? []);
  push("owner_login: ok");

  const channels = await fetchJson(`/api/channels?shop_id=${encodeURIComponent(SHOP_ID)}`, {
    headers: cookie ? { cookie } : {},
  });
  if (!channels.ok || !channels.json) {
    push(`channels: HTTP ${channels.status}`);
    console.log(lines.join("\n"));
    process.exit(1);
  }

  const tg = asRecord(channels.json.telegram);
  const wa = asRecord(channels.json.whatsapp);
  push(
    `telegram: configured=${bool(tg?.configured)} inbound_ready=${bool(tg?.inbound_ready)} webhook_secret_set=${bool(tg?.webhook_secret_set)} gap=${str(tg?.inbound_gap) || "none"}`,
  );
  push(
    `whatsapp: outbound_ready=${bool(wa?.outbound_ready)} inbound_ready=${bool(wa?.inbound_ready)} gap=${str(wa?.inbound_gap) || "none"}`,
  );
  push(`telegram.webhook_url: ${str(tg?.webhook_url) || "/api/webhooks/telegram"}`);

  // Soft webhook smoke without a valid secret/token should not crash the shop.
  const tgMissingSecret = await fetchJson("/api/webhooks/telegram", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ update_id: 1 }),
  });
  push(`telegram_webhook_smoke: HTTP ${tgMissingSecret.status} (expect 403 when secret set, 503 skipped when token missing)`);

  if (tg?.inbound_ready === true) {
    // Temporarily select Telegram so probe can run, then restore.
    const beforeChannel = str(channels.json.channel) || "none";
    const beforeChat = channels.json.telegram_chat_id == null ? null : str(channels.json.telegram_chat_id);
    await fetchJson("/api/channels", {
      method: "PUT",
      headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
      body: JSON.stringify({ shop_id: SHOP_ID, channel: "telegram", telegram_chat_id: beforeChat || "999001" }),
    });
    const probe = await fetchJson("/api/channels/probe", {
      method: "POST",
      headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
      body: JSON.stringify({ shop_id: SHOP_ID }),
    });
    const username = probe.json && typeof asRecord(probe.json)?.username === "string" ? String(asRecord(probe.json)?.username) : null;
    push(`telegram_probe: ${probe.ok ? `ok${username ? ` @${username}` : ""}` : `HTTP ${probe.status}`}`);
    await fetchJson("/api/channels", {
      method: "PUT",
      headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
      body: JSON.stringify({ shop_id: SHOP_ID, channel: beforeChannel, telegram_chat_id: beforeChat }),
    });
  } else {
    push("telegram_probe: skipped (token missing — soft-fail; Counter still works)");
  }

  console.log(lines.join("\n"));
  process.exit(health.ok && login.ok && channels.ok ? 0 : 1);
}

async function fetchJson(
  path: string,
  init?: RequestInit,
): Promise<{ ok: boolean; status: number; json: Json | null; headers: Headers }> {
  const response = await fetch(`${BASE}${path}`, init);
  const json = (await response.json().catch(() => null)) as Json | null;
  return { ok: response.ok, status: response.status, json, headers: response.headers };
}

function cookieFrom(setCookies: string[]): string {
  return setCookies.map((line) => line.split(";")[0] || "").filter(Boolean).join("; ");
}

function asRecord(value: unknown): Json | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : null;
}

function bool(value: unknown): boolean {
  return value === true;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
