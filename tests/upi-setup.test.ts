/** Shop UPI ID: placeholder warning in the brief, UPI link with payee name. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SHOP_ID, resetOrders, sql, startChat } from "./helpers/transcript";
import { isValidUpiVpa, upiVpaNeedsSetup, UPI_SETUP_WARNING } from "../lib/shop-profile";
import { buildBriefData, renderBrief, briefSummarySentence } from "../lib/daily-brief";
import { parseUpiLink } from "../lib/order-labels";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
vi.mock("../lib/sie", async (orig) => (await import("./helpers/transcript")).sieMock(await orig()));

async function orders() {
  return (await import("../lib/orders")) as unknown as {
    handleInbound: Parameters<typeof startChat>[0];
    payOrder: (id: string, method: "counter" | "upi") => Promise<Record<string, unknown>>;
    buildUpiLink: (vpa: string, total: number, id: string, name?: string) => string;
  };
}

beforeEach(resetOrders);

describe("upiVpaNeedsSetup", () => {
  it.each([[null, true], [undefined, true], ["", true], ["  ", true], ["shop@upi", true], ["SHOP@UPI", true], ["ramesh@okhdfc", false]])(
    "%s -> %s",
    (value, expected) => expect(upiVpaNeedsSetup(value as string | null)).toBe(expected),
  );
  it("has a clear warning text", () => expect(UPI_SETUP_WARNING).toMatch(/UPI ID is not set/));
});

describe("UPI link", () => {
  it("adds the URL-encoded shop name as pn and keeps the other params", async () => {
    const { buildUpiLink } = await orders();
    const link = buildUpiLink("ramesh@okhdfc", 3800, "order-1", "Ramesh & Sons Kirana");
    expect(link).toBe("upi://pay?pa=ramesh@okhdfc&pn=Ramesh%20%26%20Sons%20Kirana&am=38&cu=INR&tn=order-1");
    expect(parseUpiLink(link)).toMatchObject({ vpa: "ramesh@okhdfc", amount: "38", note: "order-1" });
  });

  it("omits pn when there is no shop name", async () => {
    const { buildUpiLink } = await orders();
    expect(buildUpiLink("a@b", 1250, "o")).toBe("upi://pay?pa=a@b&am=12.50&cu=INR&tn=o");
  });

  it("a UPI draft still gets a link while the VPA is the placeholder, and it carries the shop name", async () => {
    const { handleInbound, payOrder } = await orders();
    const chat = await startChat(handleInbound);
    await chat.say("2 parle g aur 1 tata salt");
    await chat.say("bas");
    const paid = await payOrder(String(chat.orderId), "upi");
    const link = String((paid.order as Record<string, unknown>).upi_link);
    expect(link).toContain("pa=shop@upi");
    expect(link).toContain(`pn=${encodeURIComponent("BaatKhata Kirana")}`);
    expect(String(paid.message)).toContain("upi://pay");
  });
});

describe("daily brief warning", () => {
  it("warns while the VPA is the placeholder, in every language, and not once it is set", async () => {
    let data = await buildBriefData(SHOP_ID);
    expect(data.upi_vpa_missing).toBe(true);
    expect(renderBrief(data, "en")).toContain("Shop UPI ID is not set");
    for (const language of ["hinglish", "hi", "kn", "kanglish", "ta", "tanglish", "te", "telgish", "ml", "malayalish"]) {
      expect(renderBrief(data, language), language).not.toContain("Shop UPI ID is not set");
      expect(renderBrief(data, language), language).toContain("UPI ID");
    }
    expect(renderBrief(data, "en")).not.toContain("Nothing needs your attention");
    expect(briefSummarySentence(data)).toContain("UPI ID is not set");
    await sql(`UPDATE shops SET upi_vpa = 'ramesh@okhdfc' WHERE id = $1`, [SHOP_ID]);
    data = await buildBriefData(SHOP_ID);
    expect(data.upi_vpa_missing).toBe(false);
    expect(renderBrief(data, "en")).not.toContain("UPI ID");
  });

  it("an empty VPA also warns", async () => {
    await sql(`UPDATE shops SET upi_vpa = '' WHERE id = $1`, [SHOP_ID]);
    expect((await buildBriefData(SHOP_ID)).upi_vpa_missing).toBe(true);
  });
});

describe("isValidUpiVpa", () => {
  it.each([["ramesh@okhdfc", true], ["  ramesh@okhdfc ", true], ["shop@upi", true], ["ramesh", false], ["@bank", false], ["", false], ["a b@bank", false]])(
    "%s -> %s",
    (value, expected) => expect(isValidUpiVpa(value)).toBe(expected),
  );
});
