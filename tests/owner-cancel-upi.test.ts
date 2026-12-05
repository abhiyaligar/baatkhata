/** Owner cancel across statuses, SKU origins and fulfilment. Regression: cancelling a UPI draft returned 500. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SHOP_ID, resetOrders, sql, startChat } from "./helpers/transcript";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
vi.mock("../lib/sie", async (orig) => (await import("./helpers/transcript")).sieMock(await orig()));

const TATA_SALT_022 = "66666666-6666-4666-8666-000000000034";

async function orders() {
  return (await import("../lib/orders")) as unknown as {
    handleInbound: Parameters<typeof startChat>[0];
    payOrder: (id: string, method: "counter" | "upi") => Promise<Record<string, unknown>>;
    httpFailure: (err: unknown) => { status: number; body: { error: string } };
  };
}

type Setup = { status: "upi_draft" | "held_for_counter" | "awaiting_payment_choice" | "on_credit"; text: string; productIds: string[] };

/** Build the order through the real chat flow so upi_link, stock and ledger rows match production. `between` runs after payment, before udhaar (fulfilment is not editable on credit). */
async function buildOrder(setup: Setup, between?: (id: string, scope: { customerId: string; chatThreadId: string }) => Promise<void>) {
  const { handleInbound, payOrder } = await orders();
  const chat = await startChat(handleInbound, { language: "en" });
  await chat.say(setup.text);
  await chat.say("bas");
  const id = String(chat.orderId);
  if (setup.status === "upi_draft") await payOrder(id, "upi");
  if (setup.status === "held_for_counter" || setup.status === "on_credit") await payOrder(id, "counter");
  await between?.(id, chat.scope!);
  if (setup.status === "on_credit") {
    const { applyOwnerOrderAction } = await import("../lib/order-actions");
    await applyOwnerOrderAction(id, "put_on_credit");
  }
  return { id, scope: chat.scope! };
}

async function onHandOf(ids: string[]): Promise<number[]> {
  const rows = await sql(`SELECT id::text AS id, on_hand::float AS on_hand FROM products WHERE id = ANY($1::uuid[])`, [ids]);
  return ids.map((id) => Number(rows.find((r) => r.id === id)!.on_hand));
}

beforeEach(resetOrders);

describe("owner cancel of a UPI draft (production 500)", () => {
  it("cancels a migration-022 SKU, pickup set via setOrderFulfillment", async () => {
    const { id, scope } = await buildOrder({ status: "upi_draft", text: "1 tata salt", productIds: [TATA_SALT_022] });
    const { setOrderFulfillment } = await import("../lib/customer-order-actions");
    await setOrderFulfillment({ orderId: id, shopId: SHOP_ID, customerId: scope.customerId, fulfillment: "pickup", deliveryNote: "" });
    const row = (await sql(`SELECT status, upi_link FROM orders WHERE id = $1`, [id]))[0]!;
    expect(row.status).toBe("upi_draft");
    expect(row.upi_link).toBeTruthy();
    const lineProducts = (await sql(`SELECT product_id::text AS p FROM order_lines WHERE order_id = $1`, [id])).map((r) => r.p);
    expect(lineProducts).toEqual([TATA_SALT_022]);
    const before = await onHandOf([TATA_SALT_022]);

    const { applyOwnerOrderAction } = await import("../lib/order-actions");
    const out = await applyOwnerOrderAction(id, "cancel");
    expect(out.status).toBe("cancelled");
    expect((await sql(`SELECT status, upi_link FROM orders WHERE id = $1`, [id]))[0]).toMatchObject({ status: "cancelled", upi_link: null });
    expect((await onHandOf([TATA_SALT_022]))[0]).toBe(before[0]! + 1);
  });

  it("routes failures as JSON, not a bare 500, and logs the real error", async () => {
    const { httpFailure } = await orders();
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const pgError = Object.assign(new Error('new row for relation "orders" violates check constraint "orders_upi_link_check"'), { code: "23514" });
    const failure = httpFailure(pgError);
    expect(failure.status).toBe(409);
    expect(failure.body.error).toMatch(/could not be completed|conflict/i);
    expect(failure.body.error).not.toMatch(/violates|relation/);
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe("other owner actions on a UPI draft with a link", () => {
  it.each([
    ["confirm", "confirmed"],
    ["mark_paid", "paid"],
  ] as const)("%s clears the UPI link instead of failing the check constraint", async (action, status) => {
    const { id } = await buildOrder({ status: "upi_draft", text: "1 tata salt", productIds: [] });
    expect((await sql(`SELECT upi_link FROM orders WHERE id = $1`, [id]))[0]!.upi_link).toBeTruthy();
    const { applyOwnerOrderAction } = await import("../lib/order-actions");
    expect((await applyOwnerOrderAction(id, action)).status).toBe(status);
    expect((await sql(`SELECT status, upi_link FROM orders WHERE id = $1`, [id]))[0]).toMatchObject({ status, upi_link: null });
  });
});

const STATUSES: Setup["status"][] = ["upi_draft", "held_for_counter", "awaiting_payment_choice", "on_credit"];
const SKUS = [
  { label: "seed SKU", text: "2 parle g" },
  { label: "migration-022 SKU", text: "1 tata salt" },
];
const FULFILMENTS = ["unset", "pickup", "delivery"] as const;

describe("owner cancel matrix", () => {
  for (const status of STATUSES) {
    for (const sku of SKUS) {
      for (const fulfilment of FULFILMENTS) {
        it(`${status} / ${sku.label} / fulfilment ${fulfilment}`, async () => {
          const { id } = await buildOrder({ status, text: sku.text, productIds: [] }, async (orderId, scope) => {
            if (fulfilment === "unset") return;
            const { setOrderFulfillment } = await import("../lib/customer-order-actions");
            await setOrderFulfillment({
              orderId,
              shopId: SHOP_ID,
              customerId: scope.customerId,
              fulfillment: fulfilment,
              deliveryNote: fulfilment === "delivery" ? "12, 3rd Cross, Hebbal" : "",
            });
          });
          const productIds = (await sql(`SELECT DISTINCT product_id::text AS p FROM order_lines WHERE order_id = $1 AND product_id IS NOT NULL`, [id])).map((r) => String(r.p));
          expect(productIds.length).toBeGreaterThan(0);
          const taken = status !== "awaiting_payment_choice";
          const before = await onHandOf(productIds);
          const { applyOwnerOrderAction } = await import("../lib/order-actions");
          const out = await applyOwnerOrderAction(id, "cancel");
          expect(out.status).toBe("cancelled");
          expect((await sql(`SELECT status, upi_link FROM orders WHERE id = $1`, [id]))[0]).toMatchObject({ status: "cancelled", upi_link: null });
          const after = await onHandOf(productIds);
          if (taken) expect(after.reduce((a, b) => a + b, 0)).toBeGreaterThan(before.reduce((a, b) => a + b, 0));
          else expect(after).toEqual(before);
          if (status === "on_credit") {
            const bal = await sql(`SELECT COALESCE(SUM(CASE WHEN kind = 'credit' THEN amount_paise ELSE -amount_paise END), 0)::int AS b FROM customer_ledger WHERE order_id = $1`, [id]);
            expect(bal[0]!.b).toBe(0);
          }
        });
      }
    }
  }
});
