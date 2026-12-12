/**
 * Full Telegram order→pay E2E against a live host (default production).
 * Never prints secret values — only readiness, statuses, and order ids.
 *
 * Usage:
 *   OWNER_PIN=… npm run e2e:telegram
 *   BASE_URL=https://baatkhata.onrender.com OWNER_PIN=… npm run e2e:telegram
 *
 * When TELEGRAM_WEBHOOK_SECRET is set locally, also POSTs signed webhook updates.
 * Otherwise uses owner POST /api/channels/simulate-inbound (token already on Render).
 * WhatsApp stays optional (expect soft-fail).
 */
const BASE = (process.env.BASE_URL || "https://baatkhata.onrender.com").replace(/\/$/, "");
const SHOP_ID = process.env.NEXT_PUBLIC_SHOP_ID || "11111111-1111-4111-8111-111111111111";
const OWNER_PIN = process.env.OWNER_PIN?.trim() || "";
const WEBHOOK_SECRET = process.env.TELEGRAM_WEBHOOK_SECRET?.trim() || "";

type Json = Record<string, unknown>;

async function main(): Promise<void> {
  const lines: string[] = [];
  const push = (line: string) => lines.push(line);
  let failed = false;

  push(`base: ${BASE}`);
  push(`shop_id: ${SHOP_ID}`);
  push(`telegram_webhook: ${BASE}/api/webhooks/telegram`);
  push(`webhook_secret_local: ${WEBHOOK_SECRET ? "set" : "missing"}`);

  if (!OWNER_PIN) {
    push("owner: missing OWNER_PIN (required; never commit the value)");
    console.log(lines.join("\n"));
    process.exit(1);
  }

  const health = await fetchJson("/api/health");
  push(`health: ${health.ok ? "ok" : `HTTP ${health.status}`}`);
  if (!health.ok) failed = true;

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
  const tg = asRecord(channels.json?.telegram);
  const wa = asRecord(channels.json?.whatsapp);
  push(
    `telegram: configured=${bool(tg?.configured)} inbound_ready=${bool(tg?.inbound_ready)} webhook_secret_set=${bool(tg?.webhook_secret_set)} gap=${str(tg?.inbound_gap) || "none"}`,
  );
  push(
    `whatsapp: inbound_ready=${bool(wa?.inbound_ready)} gap=${str(wa?.inbound_gap) || "none"} (optional)`,
  );

  const nosecret = await fetchJson("/api/webhooks/telegram", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ update_id: 1 }),
  });
  push(`telegram_webhook_nosecret: HTTP ${nosecret.status}`);

  // WhatsApp optional soft-fail
  const waSim = await fetchJson("/api/channels/simulate-inbound", {
    method: "POST",
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: JSON.stringify({ shop_id: SHOP_ID, channel: "whatsapp", text: "Maggi 2", skip_reply: true }),
  });
  push(`whatsapp_simulate: HTTP ${waSim.status} skipped=${bool(asRecord(waSim.json)?.skipped)}`);

  if (tg?.inbound_ready !== true) {
    push("telegram_e2e: skipped (token missing on server — soft-fail)");
    console.log(lines.join("\n"));
    process.exit(failed || !health.ok ? 1 : 0);
  }

  // Clear any stuck /start-style open order on the known live peer (reply skipped).
  await fetchJson("/api/channels/simulate-inbound", {
    method: "POST",
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: JSON.stringify({
      shop_id: SHOP_ID,
      channel: "telegram",
      remote_id: "1153405388",
      text: "/cancel",
      skip_reply: true,
    }),
  });

  const remoteId = String(-(910_000_000 + (Date.now() % 8_000_000)));
  push(`e2e_remote_id: ${remoteId}`);

  // /start must not create an order
  const startRes = await simulate(cookie, remoteId, "/start");
  const startResult = asRecord(asRecord(startRes.json)?.result);
  push(
    `simulate_start: HTTP ${startRes.status} command=${str(startResult?.command) || "?"} status=${str(startResult?.status) || "?"}`,
  );
  if (!startRes.ok || startResult?.command !== "start") failed = true;

  // Order
  const orderRes = await simulate(cookie, remoteId, "Maggi 2");
  const orderResult = asRecord(asRecord(orderRes.json)?.result);
  const orderId = str(orderResult?.order_id) || str(asRecord(orderResult?.order)?.id);
  const orderStatus = str(orderResult?.status) || str(asRecord(orderResult?.order)?.status);
  push(`simulate_order: HTTP ${orderRes.status} status=${orderStatus || "?"} order=${orderId || "?"}`);
  if (!orderRes.ok || orderStatus !== "confirming_done" || !orderId) failed = true;

  // Cash on delivery (closes bill from confirming_done, then holds)
  const payRes = await simulate(cookie, remoteId, "counter");
  const payResult = asRecord(asRecord(payRes.json)?.result);
  const payStatus = str(payResult?.status) || str(asRecord(payResult?.order)?.status);
  const payMethod = str(asRecord(payResult?.order)?.pay_method);
  push(`simulate_pay: HTTP ${payRes.status} status=${payStatus || "?"} pay_method=${payMethod || "?"}`);
  if (!payRes.ok || payStatus !== "held_for_counter" || payMethod !== "counter") failed = true;

  // Signed webhook deepen when secret is present locally
  if (WEBHOOK_SECRET) {
    const hookRemote = String(-(920_000_000 + (Date.now() % 8_000_000)));
    const hookOrder = await signedWebhook(hookRemote, "Maggi 2");
    const hookOrderResult = asRecord(asRecord(hookOrder.json)?.result);
    const hookOrderId = str(hookOrderResult?.order_id) || str(asRecord(hookOrderResult?.order)?.id);
    const hookOrderStatus = str(hookOrderResult?.status) || str(asRecord(hookOrderResult?.order)?.status);
    push(
      `webhook_order: HTTP ${hookOrder.status} status=${hookOrderStatus || "?"} order=${hookOrderId || "?"} reply_error=${hookOrderResult?.reply_error ? "yes" : "no"}`,
    );
    if (!hookOrder.ok || hookOrderStatus !== "confirming_done") failed = true;

    const hookPay = await signedWebhook(hookRemote, "counter");
    const hookPayResult = asRecord(asRecord(hookPay.json)?.result);
    const hookPayStatus = str(hookPayResult?.status) || str(asRecord(hookPayResult?.order)?.status);
    push(`webhook_pay: HTTP ${hookPay.status} status=${hookPayStatus || "?"}`);
    if (!hookPay.ok || hookPayStatus !== "held_for_counter") failed = true;
  } else {
    push("webhook_signed_e2e: skipped (set TELEGRAM_WEBHOOK_SECRET locally to deepen Bot API path)");
  }

  push(`e2e: ${failed ? "FAIL" : "PASS"}`);
  console.log(lines.join("\n"));
  process.exit(failed ? 1 : 0);
}

async function simulate(cookie: string, remoteId: string, text: string) {
  return fetchJson("/api/channels/simulate-inbound", {
    method: "POST",
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: JSON.stringify({
      shop_id: SHOP_ID,
      channel: "telegram",
      remote_id: remoteId,
      text,
      skip_reply: true,
    }),
  });
}

async function signedWebhook(remoteId: string, text: string) {
  return fetchJson("/api/webhooks/telegram", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-telegram-bot-api-secret-token": WEBHOOK_SECRET,
    },
    body: JSON.stringify({
      update_id: Date.now() % 1_000_000_000,
      message: {
        message_id: Date.now() % 1_000_000,
        chat: { id: Number(remoteId) },
        text,
      },
    }),
  });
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
