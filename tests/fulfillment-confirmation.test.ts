/** Saving pickup or delivery posts a bot message in the customer's language (all 11 languages). */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SHOP_ID, resetOrders, sql, startChat } from "./helpers/transcript";
import { templatesFor, type TemplateLanguage } from "../lib/reply-templates";
import { FULFILLMENT_LABEL } from "../lib/customer-orders";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
vi.mock("../lib/sie", async (orig) => (await import("./helpers/transcript")).sieMock(await orig()));

const LANGUAGES: TemplateLanguage[] = ["en", "hinglish", "hi", "kn", "kanglish", "ta", "tanglish", "te", "telgish", "ml", "malayalish"];

async function orders() {
  return (await import("../lib/orders")) as unknown as {
    handleInbound: Parameters<typeof startChat>[0];
    payOrder: (id: string, method: "counter" | "upi") => Promise<Record<string, unknown>>;
  };
}
async function actions() {
  return import("../lib/customer-order-actions");
}

async function upiDraft(language = "hinglish") {
  const { handleInbound, payOrder } = await orders();
  const chat = await startChat(handleInbound, { language });
  await chat.say("2 parle g aur 1 tata salt");
  await chat.say("bas");
  await payOrder(String(chat.orderId), "upi");
  return { orderId: String(chat.orderId), scope: chat.scope! };
}

const botMessages = (orderId: string) =>
  sql(`SELECT body, language, payload FROM messages WHERE order_id = $1 AND payload->>'kind' = 'fulfillment_saved' ORDER BY created_at`, [orderId]);

beforeEach(resetOrders);

describe("fulfilment confirmation message", () => {
  it("delivery posts 'Delivery to <address> noted' in the customer's chat", async () => {
    const chat = await upiDraft("en");
    const { setOrderFulfillment } = await actions();
    await sql(`UPDATE orders SET language = 'en' WHERE id = $1`, [chat.orderId]);
    await setOrderFulfillment({
      orderId: chat.orderId,
      shopId: SHOP_ID,
      customerId: chat.scope.customerId,
      fulfillment: "delivery",
      deliveryNote: "12, 3rd Cross, Hebbal",
    });
    const rows = await botMessages(chat.orderId);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.body).toBe("Delivery to 12, 3rd Cross, Hebbal noted.");
    const thread = await sql(`SELECT chat_thread_id::text AS t, direction, audience FROM messages WHERE order_id = $1 AND payload->>'kind' = 'fulfillment_saved'`, [chat.orderId]);
    expect(thread[0]).toMatchObject({ t: chat.scope.chatThreadId, direction: "out", audience: "customer" });
  });

  it("pickup posts a pickup note and clears the address", async () => {
    const chat = await upiDraft("en");
    await sql(`UPDATE orders SET language = 'en' WHERE id = $1`, [chat.orderId]);
    const { setOrderFulfillment } = await actions();
    const base = { orderId: chat.orderId, shopId: SHOP_ID, customerId: chat.scope.customerId };
    await setOrderFulfillment({ ...base, fulfillment: "delivery", deliveryNote: "Hebbal" });
    await setOrderFulfillment({ ...base, fulfillment: "pickup", deliveryNote: "" });
    const rows = await botMessages(chat.orderId);
    expect(rows.map((row) => row.body)).toEqual([expect.stringContaining("Hebbal"), "Pickup at the shop noted."]);
    expect((await sql(`SELECT fulfillment, delivery_note FROM orders WHERE id = $1`, [chat.orderId]))[0]).toEqual({ fulfillment: "pickup", delivery_note: null });
  });

  it.each(LANGUAGES)("%s message uses that language's template", async (language) => {
    const chat = await upiDraft("hinglish");
    await sql(`UPDATE orders SET language = $2 WHERE id = $1`, [chat.orderId, language]);
    const { setOrderFulfillment } = await actions();
    const base = { orderId: chat.orderId, shopId: SHOP_ID, customerId: chat.scope.customerId };
    await setOrderFulfillment({ ...base, fulfillment: "delivery", deliveryNote: "12, 3rd Cross, Hebbal" });
    await setOrderFulfillment({ ...base, fulfillment: "pickup", deliveryNote: null });
    const t = templatesFor(language);
    const rows = await botMessages(chat.orderId);
    expect(rows.map((row) => row.body)).toEqual([t.fulfilDelivery("12, 3rd Cross, Hebbal"), t.fulfilPickup]);
    expect(rows[0]!.body).toContain("12, 3rd Cross, Hebbal");
    expect(rows[0]!.language).toBe(language);
  });

  it("a rejected change (closed order) posts nothing", async () => {
    const chat = await upiDraft("en");
    await sql(`UPDATE orders SET status = 'cancelled', upi_link = NULL WHERE id = $1`, [chat.orderId]);
    const { setOrderFulfillment } = await actions();
    await expect(
      setOrderFulfillment({ orderId: chat.orderId, shopId: SHOP_ID, customerId: chat.scope.customerId, fulfillment: "pickup", deliveryNote: null }),
    ).rejects.toThrow();
    expect(await botMessages(chat.orderId)).toEqual([]);
  });

  it("labels used by the Order panel", () => {
    expect(FULFILLMENT_LABEL).toEqual({ pickup: "Pickup at the shop", delivery: "Home delivery" });
  });
});
