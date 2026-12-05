import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
const sendTelegramText = vi.fn(async (_chat: string, _text: string) => undefined);
const sendWhatsAppText = vi.fn(async (_to: string, _text: string) => undefined);
vi.mock("../lib/webhooks/telegram", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  sendTelegramText: (chat: string, text: string) => sendTelegramText(chat, text),
}));
vi.mock("../lib/webhooks/whatsapp", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  sendWhatsAppText: (to: string, text: string) => sendWhatsAppText(to, text),
}));
const sendMail = vi.fn(async (_m: { to: string; subject: string; text: string }) => ({ ok: true as const, id: "m1" }));
vi.mock("../lib/mail", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  mailConfigured: () => process.env.TEST_MAIL === "1",
  sendMail: (m: { to: string; subject: string; text: string }) => sendMail(m),
}));

import { CHAT_LANGUAGE_PREFERENCE_IDS } from "../lib/chat-language-preference";
import { OWNER_ONLY_TOOL_NAMES } from "../lib/counter-guardrails";
import { OWNER_AI_DEFAULT_FAVORITES } from "../lib/owner-ai-favorites";
import { OWNER_ACTION_TOOLS, tryRunActionTool } from "../lib/owner-assistant-actions";
import { ownerLanguageSystemAddon } from "../lib/owner-assistant-language";
import { executeConfirmedAction } from "../lib/owner-assistant-ops";
import { OWNER_REPORT_TOOLS, tryRunReportTool } from "../lib/owner-assistant-reports";
import { checkReplyNumbers } from "../lib/owner-money-check";
import { addCredit, getBalance } from "../lib/udhaar";
import { udhaarReminderText } from "../lib/udhaar-reminders";
import { SHOP_ID, resetOrders, sql } from "./helpers/transcript";

async function customer(
  name: string,
  extra: { phone?: string | null; telegram?: string | null; email?: string | null; language?: string } = {},
): Promise<string> {
  const rows = await sql(
    `INSERT INTO customers (shop_id, name, phone, telegram_chat_id, email, password_hash, language)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [SHOP_ID, name, extra.phone ?? null, extra.telegram ?? null, extra.email ?? null, extra.email ? "x" : null, extra.language ?? "hinglish"],
  );
  return String(rows[0]!.id);
}

async function run(name: string, args: Record<string, unknown> = {}) {
  const call = { id: "t", type: "function" as const, function: { name, arguments: JSON.stringify(args) } };
  const out = (await tryRunReportTool(SHOP_ID, call)) ?? (await tryRunActionTool(SHOP_ID, call));
  if (!out) throw new Error(`not a tool: ${name}`);
  return { out: out as typeof out & { pending?: Parameters<typeof executeConfirmedAction>[1] | null }, json: JSON.parse(out.content) as Record<string, any> };
}

beforeEach(async () => {
  await resetOrders();
  sendTelegramText.mockClear();
  sendWhatsAppText.mockClear();
  sendMail.mockClear();
  process.env.TELEGRAM_BOT_TOKEN = "test-token";
  delete process.env.WHATSAPP_TOKEN;
  delete process.env.WHATSAPP_PHONE_NUMBER_ID;
  delete process.env.TEST_MAIL;
});

describe("registry", () => {
  const names = ["udhaar_balances", "customer_udhaar", "add_udhaar", "record_udhaar_payment", "send_udhaar_reminder"];

  it("lists all five tools as owner-only", () => {
    const defined = [...OWNER_REPORT_TOOLS, ...OWNER_ACTION_TOOLS].map((t) => t.function.name);
    for (const name of names) {
      expect(defined).toContain(name);
      expect(OWNER_ONLY_TOOL_NAMES).toContain(name);
    }
  });

  it("has an Udhaar chip and triggers in all 11 languages", () => {
    expect(OWNER_AI_DEFAULT_FAVORITES.map((f) => f.label)).toContain("Udhaar");
    for (const id of CHAT_LANGUAGE_PREFERENCE_IDS) {
      const addon = ownerLanguageSystemAddon(id);
      expect(addon, id).toContain("udhaar_balances");
      expect(addon, id).toContain("send_udhaar_reminder");
    }
  });
});

describe("reads", () => {
  it("udhaar_balances gives integer paise, a total and filters", async () => {
    const a = await customer("Ramesh Kumar");
    const b = await customer("Sita Devi");
    await addCredit(SHOP_ID, a, 50_000);
    await addCredit(SHOP_ID, b, 120_050);
    const { json } = await run("udhaar_balances", {});
    expect(json.total_outstanding_paise).toBe(170_050);
    expect(json.customers[0].name).toBe("Sita Devi");
    expect(json.customers[0].balance_paise).toBe(120_050);
    expect(json.summary_sentence).toContain("₹1700.50");
    const big = await run("udhaar_balances", { min_amount_rupees: 1000 });
    expect(big.json.customer_count).toBe(1);
    const old = await run("udhaar_balances", { older_than_days: 30 });
    expect(old.json.customer_count).toBe(0);
  });

  it("customer_udhaar finds by fuzzy name and asks when ambiguous", async () => {
    const a = await customer("Ramesh Kumar");
    await customer("Ramesh Gupta");
    await addCredit(SHOP_ID, a, 30_000);
    const one = await run("customer_udhaar", { name: "kumar" });
    expect(one.json.balance_paise).toBe(30_000);
    expect(one.json.entries[0].kind).toBe("credit");
    const many = await run("customer_udhaar", { name: "ramesh" });
    expect(many.json.ambiguous).toBe(true);
    expect(many.json.question).toContain("Which customer");
    expect(String(many.json.summary_sentence)).not.toMatch(/ask the owner/i);
    const body = `${many.json.question} 2 orders`;
    const checked = checkReplyNumbers(body, [{ name: "customer_udhaar", content: many.out.content }]);
    expect(checked).not.toMatch(/ask the owner/i);
    expect(checked.match(/match "ramesh"/g)?.length ?? 0).toBeLessThanOrEqual(1);
    const none = await run("customer_udhaar", { name: "zzzzqq" });
    expect(none.out.ok).toBe(false);
  });

  it("passes the reply number post-check", async () => {
    const a = await customer("Ramesh Kumar");
    await addCredit(SHOP_ID, a, 50_000);
    const { out } = await run("udhaar_balances", {});
    const results = [{ name: "udhaar_balances", content: out.content }];
    const good = "Ramesh Kumar owes ₹500.00 and the total is ₹500.00.";
    expect(checkReplyNumbers(good, results)).toBe(good);
    const wrong = "Total udhaar is ₹999.00.";
    expect(checkReplyNumbers(wrong, results)).not.toBe(wrong);
  });
});

describe("confirm-then-act writes", () => {
  it("add_udhaar writes nothing until confirmed", async () => {
    const id = await customer("Ramesh Kumar");
    const { out, json } = await run("add_udhaar", { name: "Ramesh", amount_rupees: 500 });
    expect(json.needs_confirmation).toBe(true);
    expect(out.pending?.steps[0]?.tool).toBe("add_udhaar");
    expect((await getBalance(SHOP_ID, id)).balance_paise).toBe(0);
    const done = await executeConfirmedAction(SHOP_ID, out.pending!);
    expect(done.ok).toBe(true);
    expect((await getBalance(SHOP_ID, id)).balance_paise).toBe(50_000);
  });

  it("add_udhaar rejects bad amounts and unknown or ambiguous customers", async () => {
    await customer("Ramesh Kumar");
    await customer("Ramesh Gupta");
    expect((await run("add_udhaar", { name: "Ramesh Kumar", amount_rupees: 0 })).out.ok).toBe(false);
    expect((await run("add_udhaar", { name: "Ramesh Kumar", amount_rupees: -5 })).out.ok).toBe(false);
    expect((await run("add_udhaar", { name: "Nobody Here", amount_rupees: 5 })).out.ok).toBe(false);
    const amb = await run("add_udhaar", { name: "Ramesh", amount_rupees: 5 });
    expect(amb.json.ambiguous).toBe(true);
    expect(amb.out.pending ?? null).toBeNull();
  });

  it("uses the strict amount parser: more than two decimals is rejected", async () => {
    await customer("Ramesh Kumar");
    expect((await run("add_udhaar", { name: "Ramesh", amount_rupees: 10.005 })).out.ok).toBe(false);
    expect((await run("add_udhaar", { name: "Ramesh", amount_rupees: "10.50" })).out.ok).toBe(true);
    expect((await run("add_udhaar", { name: "Ramesh", amount_rupees: 10.5 })).json.plan.steps[0].args.amount_paise).toBe(1050);
  });

  it("customer_udhaar says so when the shop owes the customer", async () => {
    const id = await customer("Ramesh Kumar");
    await addCredit(SHOP_ID, id, 10_000);
    await sql(
      `INSERT INTO customer_ledger (shop_id, customer_id, kind, sign, amount_paise, method, created_by) VALUES ($1, $2, 'payment', -1, 30000, 'cash', 'owner')`,
      [SHOP_ID, id],
    );
    const { json } = await run("customer_udhaar", { name: "Ramesh" });
    expect(json.summary_sentence).toContain("the shop owes them");
    expect(json.summary_sentence).not.toContain("owes nothing");
  });

  it("record_udhaar_payment needs a method, caps at the balance and writes only after confirm", async () => {
    const id = await customer("Ramesh Kumar");
    await addCredit(SHOP_ID, id, 50_000);
    expect((await run("record_udhaar_payment", { name: "Ramesh", amount_rupees: 100 })).out.ok).toBe(false);
    const over = await run("record_udhaar_payment", { name: "Ramesh", amount_rupees: 900, method: "cash" });
    expect(over.out.ok).toBe(false);
    expect(over.json.error).toContain("less than");
    const { out } = await run("record_udhaar_payment", { name: "Ramesh", amount_rupees: 200, method: "upi" });
    expect(out.pending).toBeTruthy();
    expect((await getBalance(SHOP_ID, id)).balance_paise).toBe(50_000);
    const done = await executeConfirmedAction(SHOP_ID, out.pending!);
    expect(done.ok).toBe(true);
    expect((await getBalance(SHOP_ID, id)).balance_paise).toBe(30_000);
    const row = (await sql(`SELECT method FROM customer_ledger WHERE customer_id = $1 AND kind = 'payment'`, [id]))[0]!;
    expect(row.method).toBe("upi");
  });
});

describe("send_udhaar_reminder", () => {
  it("proposes first and sends only after confirm, in the customer's language", async () => {
    const id = await customer("Ramesh Kumar", { telegram: "12345", language: "en" });
    await addCredit(SHOP_ID, id, 50_000);
    const { out, json } = await run("send_udhaar_reminder", { name: "Ramesh" });
    expect(json.needs_confirmation).toBe(true);
    expect(sendTelegramText).not.toHaveBeenCalled();
    const done = await executeConfirmedAction(SHOP_ID, out.pending!);
    expect(done.ok).toBe(true);
    expect(sendTelegramText).toHaveBeenCalledTimes(1);
    expect(sendTelegramText.mock.calls[0]![0]).toBe("12345");
    expect(sendTelegramText.mock.calls[0]![1]).toContain("Rs 500");
    expect(sendTelegramText.mock.calls[0]![1]).toContain("gentle reminder");
    const logged = await sql(`SELECT 1 FROM action_log WHERE shop_id = $1 AND action = 'udhaar_reminder_sent'`, [SHOP_ID]);
    expect(logged.length).toBe(1);
  });

  it("a repeated Confirm does not remind the same customer twice", async () => {
    const id = await customer("Ramesh Kumar", { telegram: "12345", language: "en" });
    await addCredit(SHOP_ID, id, 50_000);
    const { out } = await run("send_udhaar_reminder", { name: "Ramesh" });
    expect((await executeConfirmedAction(SHOP_ID, out.pending!)).ok).toBe(true);
    const again = await executeConfirmedAction(SHOP_ID, out.pending!);
    expect(again.ok).toBe(false);
    expect(again.summary).toContain("already reminded");
    expect(sendTelegramText).toHaveBeenCalledTimes(1);
  });

  it("a plan listing a merged duplicate and its kept customer sends one message", async () => {
    const kept = await customer("Ramesh Kumar", { telegram: "12345", language: "en" });
    const dup = await customer("Ramesh K", { telegram: "67890", language: "en" });
    await addCredit(SHOP_ID, kept, 50_000);
    await sql(`UPDATE customers SET merged_into = $1 WHERE id = $2`, [kept, dup]);
    const { out } = await run("send_udhaar_reminder", { name: "Ramesh Kumar" });
    out.pending!.steps[0]!.args.customer_ids = [kept, dup];
    await executeConfirmedAction(SHOP_ID, out.pending!);
    expect(sendTelegramText).toHaveBeenCalledTimes(1);
  });

  it("says clearly when no channel can reach the customer and sends nothing", async () => {
    const id = await customer("Ramesh Kumar", { phone: "9876501234" });
    await addCredit(SHOP_ID, id, 50_000);
    const { out, json } = await run("send_udhaar_reminder", { name: "Ramesh" });
    expect(out.ok).toBe(false);
    expect(out.pending ?? null).toBeNull();
    expect(json.error).toContain("cannot reach Ramesh Kumar");
    expect(json.error).toContain("WhatsApp is not set up");
    expect(sendTelegramText).not.toHaveBeenCalled();
    expect(sendWhatsAppText).not.toHaveBeenCalled();
  });

  it("uses WhatsApp only when configured, else email", async () => {
    const id = await customer("Ramesh Kumar", { phone: "9876501234", email: "r@gmail.com" });
    await addCredit(SHOP_ID, id, 50_000);
    process.env.TEST_MAIL = "1";
    const viaMail = await run("send_udhaar_reminder", { name: "Ramesh" });
    await executeConfirmedAction(SHOP_ID, viaMail.out.pending!);
    expect(sendWhatsAppText).not.toHaveBeenCalled();
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(sendMail.mock.calls[0]![0].to).toBe("r@gmail.com");
    process.env.WHATSAPP_TOKEN = "t";
    process.env.WHATSAPP_PHONE_NUMBER_ID = "p";
    await sql(`DELETE FROM action_log WHERE action = 'udhaar_reminder_sent'`); // skip the repeat-send cooldown
    const viaWa = await run("send_udhaar_reminder", { name: "Ramesh" });
    await executeConfirmedAction(SHOP_ID, viaWa.out.pending!);
    expect(sendWhatsAppText).toHaveBeenCalledTimes(1);
  });

  it("reminds everyone over N days, listing the ones it cannot reach", async () => {
    const a = await customer("Ramesh Kumar", { telegram: "111" });
    const b = await customer("Sita Devi");
    const c = await customer("Newer Customer", { telegram: "333" });
    for (const id of [a, b, c]) await addCredit(SHOP_ID, id, 10_000);
    await sql(`ALTER TABLE customer_ledger DISABLE TRIGGER USER`);
    await sql(`UPDATE customer_ledger SET created_at = now() - interval '40 days' WHERE customer_id = ANY($1::uuid[])`, [[a, b]]);
    await sql(`ALTER TABLE customer_ledger ENABLE TRIGGER USER`);
    const { out, json } = await run("send_udhaar_reminder", { older_than_days: 30 });
    expect(json.reachable_count).toBe(1);
    expect(json.unreachable).toEqual(["Sita Devi"]);
    expect(out.pending!.summary).toContain("cannot reach Sita Devi");
    await executeConfirmedAction(SHOP_ID, out.pending!);
    expect(sendTelegramText).toHaveBeenCalledTimes(1);
    expect(sendTelegramText.mock.calls[0]![0]).toBe("111");
  });

  it("skips a customer who settled between proposal and confirm", async () => {
    const id = await customer("Ramesh Kumar", { telegram: "12345" });
    await addCredit(SHOP_ID, id, 50_000);
    const { out } = await run("send_udhaar_reminder", { name: "Ramesh" });
    const pay = await run("record_udhaar_payment", { name: "Ramesh", amount_rupees: 500, method: "cash" });
    await executeConfirmedAction(SHOP_ID, pay.out.pending!);
    const done = await executeConfirmedAction(SHOP_ID, out.pending!);
    expect(done.ok).toBe(false);
    expect(sendTelegramText).not.toHaveBeenCalled();
  });

  it("refuses a customer who owes nothing", async () => {
    await customer("Ramesh Kumar", { telegram: "12345" });
    expect((await run("send_udhaar_reminder", { name: "Ramesh" })).out.ok).toBe(false);
  });
});

describe("reminder templates", () => {
  it("exist for every language and carry the name and amount", () => {
    for (const id of CHAT_LANGUAGE_PREFERENCE_IDS) {
      const text = udhaarReminderText({ name: "Ramesh", balancePaise: 123_450, shopName: "Sharma Store", language: id });
      expect(text, id).toContain("Ramesh");
      expect(text, id).toContain("1234.50");
      expect(text, id).toContain("Sharma Store");
    }
  });
});

describe("reserved email domains are unreachable", () => {
  it("rejects fake domains and accepts real ones", async () => {
    const { isReachableEmail } = await import("../lib/email-reachable");
    for (const e of ["kavya@baatkhata.invalid", "a@b.test", "a@x.example", "a@localhost.localhost", "a@example.com", "a@example.org", "a@mail.example.net", "nope", ""]) {
      expect(isReachableEmail(e)).toBe(false);
    }
    expect(isReachableEmail("kavya@gmail.com")).toBe(true);
  });

  it("reminder channel is null for a customer with only a .invalid email", async () => {
    const { pickReminderChannel } = await import("../lib/udhaar-reminders");
    const setup = { telegram: false, whatsapp: false, email: true };
    const base = { phone: null, telegram_chat_id: null, whatsapp_remote_id: null };
    expect(pickReminderChannel({ ...base, email: "kavya@baatkhata.invalid" }, setup)).toBeNull();
    expect(pickReminderChannel({ ...base, email: "kavya@gmail.com" }, setup)).toBe("email");
  });
});
