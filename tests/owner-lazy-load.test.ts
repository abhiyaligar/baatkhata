import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
let signedIn = true;
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("../lib/owner-auth", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  hasValidOwnerSession: () => signedIn,
}));

import { pathRequiresOwnerAuth } from "../lib/owner-auth";
import { navBadgesFromCounts } from "../lib/owner-nav-badges";
import { sectionsForView } from "../lib/owner-lazy-sections";
import { OWNER_SEARCH_ONLY_TABS, OWNER_TABS, areaIdForTab, tabTitle } from "../app/owner/desk-areas";
import { SHOP_ID, resetOrders } from "./helpers/transcript";

const root = join(__dirname, "..");
const read = (file: string) => readFileSync(join(root, file), "utf8");

describe("owner counts endpoint", () => {
  beforeEach(async () => {
    signedIn = true;
    await resetOrders();
  });

  it("is owner-only", async () => {
    const { GET } = await import("../app/api/owner/counts/route");
    signedIn = false;
    expect((await GET(new Request(`http://localhost/x?shop_id=${SHOP_ID}`))).status).toBe(401);
    expect(pathRequiresOwnerAuth("/api/owner/counts", new URLSearchParams())).toBe(true);
  });

  it("needs a shop id", async () => {
    const { GET } = await import("../app/api/owner/counts/route");
    expect((await GET(new Request("http://localhost/x"))).status).toBe(400);
  });

  it("returns only the badge numbers", async () => {
    const { GET } = await import("../app/api/owner/counts/route");
    const res = await GET(new Request(`http://localhost/x?shop_id=${SHOP_ID}`));
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(["orders", "payables", "payables_overdue", "shelf", "stock", "udhaar"]);
    for (const value of Object.values(body)) expect(typeof value).toBe("number");
  });
});

describe("badges from counts", () => {
  it("shows nothing until the counts arrive", () => {
    expect(navBadgesFromCounts(null)).toEqual({});
  });
  it("prefers overdue vendors over owed vendors", () => {
    const base = { shelf: 1, orders: 2, stock: 3, udhaar: 4, payables: 5, payables_overdue: 0 };
    expect(navBadgesFromCounts(base)).toEqual({ shelf: 1, orders: 2, stock: 3, udhaar: 4, payables: 5 });
    expect(navBadgesFromCounts({ ...base, payables_overdue: 2 }).payables).toBe(2);
  });
});

describe("what each view loads", () => {
  it("chat mode loads nothing for chat, tools, connectors and scheduled", () => {
    for (const chatView of ["chat", "tools", "connectors", "scheduled"]) {
      expect(sectionsForView({ mode: "chat", tab: "overview", chatView })).toEqual([]);
    }
    expect(sectionsForView({ mode: "chat", tab: "overview", chatView: "context" }).sort()).toEqual(["analytics", "channels", "vendors"]);
  });
  it("Overview loads only what its cards need", () => {
    expect(sectionsForView({ mode: "normal", tab: "overview", chatView: "chat" }).sort()).toEqual(["analytics", "channels", "orders", "vendors"]);
  });
  it("tabs that page themselves, and the phrases panel, load nothing here", () => {
    for (const tab of ["orders", "customers", "udhaar", "payables", "activity", "connectors", "vendors", "phrases"]) {
      expect(sectionsForView({ mode: "normal", tab, chatView: "chat" })).toEqual([]);
    }
  });
  it("each data tab loads its own sections", () => {
    expect(sectionsForView({ mode: "normal", tab: "shelf", chatView: "chat" })).toEqual(["drafts"]);
    expect(sectionsForView({ mode: "normal", tab: "messages", chatView: "chat" })).toEqual(["messages"]);
    expect(sectionsForView({ mode: "normal", tab: "channels", chatView: "chat" })).toEqual(["channels"]);
    expect(sectionsForView({ mode: "normal", tab: "autonomy", chatView: "chat" }).sort()).toEqual(["autonomy", "vendors"]);
  });
  it("opening Search adds the stock alerts it suggests restocks from", () => {
    expect(sectionsForView({ mode: "normal", tab: "shelf", chatView: "chat", searchOpen: true }).sort()).toEqual(["analytics", "drafts"]);
  });
});

describe("owner desk source", () => {
  const page = read("app/owner/page.tsx");
  const overview = read("app/owner/Overview.tsx");

  it("Overview no longer has the removed cards or the phrases panel", () => {
    for (const text of ["Order funnel", "Shelf pulse", "Conversion to held / UPI", "System status", "UnmatchedPhrases", "/api/owner/unmatched"]) {
      expect(overview).not.toContain(text);
    }
    // The old fixed cards are replaced by the customisable card layout (see tests/overview-cards.test.ts).
    expect(overview).not.toContain("Daily sales snapshot");
    expect(overview).toContain("/api/owner/overview-layout");
    expect(overview).toContain("/api/owner/overview?shop_id");
  });

  it("the phrases panel mounts only in its own search-only tab", () => {
    expect(page.match(/<UnmatchedPhrases/g)).toHaveLength(1);
    expect(page).toMatch(/<TabsContent value="phrases"[^>]*>\s*<UnmatchedPhrases/);
    expect(OWNER_TABS.some((tab) => tab.value === "phrases")).toBe(false);
    expect(tabTitle("phrases")).toBe("Phrases we could not match");
    expect(areaIdForTab("phrases")).toBe(OWNER_SEARCH_ONLY_TABS[0]!.areaId);
  });

  it("Search finds the phrases panel by its likely words", () => {
    const item = page.slice(page.indexOf('id: "action-unmatched-phrases"'));
    const block = item.slice(0, item.indexOf("action:"));
    for (const word of ["phrases", "unmatched", "could not match", "aliases"]) expect(block).toContain(`"${word}"`);
    expect(item).toMatch(/jumpTab\("phrases"\)/);
  });

  it("the floating AI button is gone but Search still opens the assistant", () => {
    expect(page).not.toContain("od-ai-fab");
    expect(read("app/owner/owner.css")).not.toContain("od-ai-fab");
    expect(page).toContain('label: "Open Chat"');
  });

  it("the desk loads data through lazy sections, not one big load", () => {
    const fetchSection = page.slice(page.indexOf("const fetchSection"), page.indexOf("const fetchCounts"));
    for (const path of ["/api/reorders", "/api/orders", "/api/suppliers", "/api/ledger", "/api/channels", "/api/analytics", "/api/autonomy"]) {
      expect(fetchSection).toContain(`"${path}"`);
    }
    // Messages are paged by MessagesPanel itself, so the desk never loads them all.
    expect(fetchSection).not.toContain('"/api/messages"');
    const load = page.slice(page.indexOf("const load = useCallback"), page.indexOf("// Lazy loading:"));
    // load() itself fetches the shop and the counts; every other data set goes through fetchSection.
    expect(load.match(/fetch\(/g)).toHaveLength(1);
    expect(load).toContain("sectionsForView(viewRef.current)");
    expect(page).toContain("/api/owner/counts");
    expect(page).not.toContain("/api/owner/udhaar?");
    expect(page).not.toContain("/api/owner/vendor-payables?");
  });

  it("initial Overview load: shop plus counts plus four sections", () => {
    const sections = sectionsForView({ mode: "normal", tab: "overview", chatView: "chat" });
    // session + shop + counts + sections. Before this change: session + shop + 8 lists + udhaar + payables = 12.
    expect(3 + sections.length).toBe(7);
  });
});
