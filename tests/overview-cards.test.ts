import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
vi.mock("../lib/sie", async (orig) => (await import("./helpers/transcript")).sieMock((await orig()) as Record<string, unknown>));
let signedIn = true;
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("../lib/owner-auth", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  hasValidOwnerSession: () => signedIn,
}));

import { pathRequiresOwnerAuth } from "../lib/owner-auth";
import { DEFAULT_LAYOUT, moveCard, resolveLayout, sanitizeLayout, toggleCard } from "../lib/overview-cards";
import { parseRequestedCards } from "../lib/overview-data";
import { SHOP_ID, sql } from "./helpers/transcript";

const layoutRoute = () => import("../app/api/owner/overview-layout/route");
const dataRoute = () => import("../app/api/owner/overview/route");
const url = (q = "") => `http://localhost/x?shop_id=${SHOP_ID}${q}`;
const put = (body: unknown) =>
  new Request("http://localhost/x", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("overview layout helpers", () => {
  it("drops unknown ids and duplicates, keeps order", () => {
    expect(sanitizeLayout(["udhaar", "nope", "sales_today", "udhaar", 4])).toEqual(["udhaar", "sales_today"]);
  });
  it("falls back to the default unless a list was saved; empty list stays empty", () => {
    expect(resolveLayout(null)).toEqual([...DEFAULT_LAYOUT]);
    expect(resolveLayout("junk")).toEqual([...DEFAULT_LAYOUT]);
    expect(resolveLayout([])).toEqual([]);
  });
  it("moves and toggles cards", () => {
    expect(moveCard(["udhaar", "vendors"], "vendors", -1)).toEqual(["vendors", "udhaar"]);
    expect(moveCard(["udhaar", "vendors"], "udhaar", -1)).toEqual(["udhaar", "vendors"]);
    expect(moveCard(["udhaar", "vendors"], "vendors", 1)).toEqual(["udhaar", "vendors"]);
    expect(toggleCard(["udhaar"], "vendors")).toEqual(["udhaar", "vendors"]);
    expect(toggleCard(["udhaar", "vendors"], "udhaar")).toEqual(["vendors"]);
  });
  it("parses requested cards, ignoring unknown", () => {
    expect(parseRequestedCards("vendors,x,vendors,udhaar")).toEqual(["vendors", "udhaar"]);
    expect(parseRequestedCards(null)).toEqual([]);
  });
});

describe("overview routes", () => {
  beforeEach(() => {
    signedIn = true;
  });

  it("are owner-only", async () => {
    expect(pathRequiresOwnerAuth("/api/owner/overview", new URLSearchParams())).toBe(true);
    expect(pathRequiresOwnerAuth("/api/owner/overview-layout", new URLSearchParams())).toBe(true);
    signedIn = false;
    expect((await (await layoutRoute()).GET(new Request(url()))).status).toBe(401);
    expect((await (await layoutRoute()).PUT(put({ shop_id: SHOP_ID, cards: [] }))).status).toBe(401);
    expect((await (await layoutRoute()).DELETE(new Request(url()))).status).toBe(401);
    expect((await (await dataRoute()).GET(new Request(url()))).status).toBe(401);
  });

  it("rejects bad input", async () => {
    const { PUT } = await layoutRoute();
    expect((await PUT(put({ shop_id: SHOP_ID, cards: "udhaar" }))).status).toBe(400);
    expect((await PUT(put({ cards: [] }))).status).toBe(400);
  });

  it("saves, reads and resets per shop, ignoring unknown ids", async () => {
    const { GET, PUT, DELETE } = await layoutRoute();
    const first = await (await GET(new Request(url()))).json();
    expect(first.cards).toEqual([...DEFAULT_LAYOUT]);
    const saved = await (await PUT(put({ shop_id: SHOP_ID, cards: ["vendors", "bogus", "udhaar"] }))).json();
    expect(saved.cards).toEqual(["vendors", "udhaar"]);
    expect((await (await GET(new Request(url()))).json()).cards).toEqual(["vendors", "udhaar"]);
    await PUT(put({ shop_id: SHOP_ID, cards: [] }));
    expect((await (await GET(new Request(url()))).json()).cards).toEqual([]);
    const reset = await (await DELETE(new Request(url()))).json();
    expect(reset.cards).toEqual([...DEFAULT_LAYOUT]);
  });

  it("ignores stored unknown ids", async () => {
    await sql(`UPDATE shops SET overview_layout = '["udhaar","gone"]'::jsonb WHERE id = $1`, [SHOP_ID]);
    const { GET } = await layoutRoute();
    expect((await (await GET(new Request(url()))).json()).cards).toEqual(["udhaar"]);
  });

  it("computes only the requested cards", async () => {
    const { GET } = await dataRoute();
    const body = await (await GET(new Request(url("&cards=vendors,udhaar,bogus")))).json();
    expect(Object.keys(body.cards).sort()).toEqual(["udhaar", "vendors"]);
    expect(body.cards.vendors.items.length).toBeLessThanOrEqual(5);
    expect(typeof body.cards.vendors.total).toBe("number");
    const none = await (await GET(new Request(url()))).json();
    expect(none.cards).toEqual({});
  });

  it("returns every data card with sane shape", async () => {
    const { GET } = await dataRoute();
    const body = await (await GET(new Request(url("&cards=sales_today,stock_alerts,orders_pending,udhaar,vendor_dues,vendors")))).json();
    for (const id of ["sales_today", "stock_alerts", "orders_pending", "udhaar", "vendor_dues", "vendors"]) {
      expect(body.cards[id], id).toBeDefined();
      expect(body.cards[id].error, id).toBeUndefined();
    }
  });
});

describe("overview data sharing", () => {
  it("reuses the orders PENDING_STATUSES and logs card errors", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("lib/overview-data.ts", "utf8");
    expect(src).toContain("PENDING_STATUSES, countPendingOrders");
    expect(src).not.toMatch(/const PENDING_STATUSES/);
    expect(src).toContain("console.error");
  });
});

describe("overview UI wiring", () => {
  it("renders cards in layout order and offers every known card in the editor", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("app/owner/Overview.tsx", "utf8");
    expect(src).toContain("layout.map((id)");
    // Cards must not mount (and fetch) before the saved layout is known, and Edit must wait for it.
    expect(src).toContain("layoutReady && !layoutFailed ? layout.map");
    expect(src).toContain("!layoutReady || layoutFailed}>Edit overview");
    expect(src).toContain("Try again");
    expect(src).toContain("Reset to default");
    expect(src).toContain("OVERVIEW_CARD_IDS.filter");
    expect(src).not.toContain("confirm(");
  });
});

describe("stock alerts days cover", () => {
  it("shows a unit with the days-cover number and keeps Out", async () => {
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { createElement } = await import("react");
    const { OverviewCard, coverLabel } = await import("../app/owner/OverviewCards");
    expect(coverLabel("1.40")).toBe("1.40 days left");
    expect(coverLabel("1")).toBe("1 day left");
    expect(coverLabel("—")).toBe("—");
    const html = renderToStaticMarkup(
      createElement(OverviewCard, {
        id: "stock_alerts",
        shopId: null,
        dataFailed: false,
        onJump: () => {},
        data: {
          total: 2,
          items: [
            { sku: "BEV-FANTA", name: "Fanta", reason: "low_cover", days_cover_display: "1.40" },
            { sku: "ATA-1", name: "Atta", reason: "out_of_stock", days_cover_display: "0" },
          ],
        },
      }),
    );
    expect(html).toContain("1.40 days left");
    expect(html).toContain("Out");
    expect(html).not.toContain(">0 days left");
  });
});
