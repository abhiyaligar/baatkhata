import { describe, expect, it } from "vitest";
import { filterRows, nextSort, paginate, sortRows } from "../lib/table-view";
import { approvableDraftIds, draftTone, groupDraftsBySku } from "../lib/shelf-drafts";
import { badgeLabel, navBadgeCounts } from "../lib/owner-nav-badges";
import { onboardingProgress, onboardingSteps } from "../lib/onboarding";
import { qtyEditText, removeLineText } from "../lib/order-line-edit";
import { applyMidCheckoutEdits } from "../lib/agent/extract";

describe("table view", () => {
  const rows = [
    { name: "b", n: 2 },
    { name: "a", n: 10 },
    { name: "", n: null as number | null },
    { name: "c", n: 2 },
  ];
  it("cycles sort asc, desc, off", () => {
    const asc = nextSort(null, "n");
    expect(asc).toEqual({ key: "n", dir: "asc" });
    const desc = nextSort(asc, "n");
    expect(desc).toEqual({ key: "n", dir: "desc" });
    expect(nextSort(desc, "n")).toBeNull();
    expect(nextSort(desc, "name")).toEqual({ key: "name", dir: "asc" });
  });
  it("sorts numerically, keeps ties stable and empties last", () => {
    const get = (row: (typeof rows)[number], key: string) => (key === "n" ? row.n : row.name);
    expect(sortRows(rows, { key: "n", dir: "asc" }, get).map((r) => r.name)).toEqual(["b", "c", "a", ""]);
    expect(sortRows(rows, { key: "n", dir: "desc" }, get).map((r) => r.name)).toEqual(["a", "b", "c", ""]);
    expect(sortRows(rows, null, get)).toEqual(rows);
  });
  it("filters case-insensitively", () => {
    expect(filterRows(rows, " A ", (r) => r.name)).toEqual([{ name: "a", n: 10 }]);
    expect(filterRows(rows, "", (r) => r.name)).toHaveLength(4);
  });
  it("paginates and clamps", () => {
    const list = Array.from({ length: 25 }, (_, i) => i);
    const p = paginate(list, 3, 10);
    expect(p.rows).toEqual([20, 21, 22, 23, 24]);
    expect(p).toMatchObject({ page: 3, pageCount: 3, from: 21, to: 25, total: 25 });
    expect(paginate(list, 99, 10).page).toBe(3);
    expect(paginate([], 1, 10)).toMatchObject({ from: 0, to: 0, pageCount: 1 });
  });
});

describe("shelf drafts", () => {
  const drafts = [
    { id: "1", sku: "RICE", status: "confirmed" },
    { id: "2", sku: "ATTA", status: "pending_owner" },
    { id: "3", sku: "RICE", status: "pending_owner" },
    { id: null, sku: "OIL", status: "pending_owner" },
    { id: "5", sku: "OIL", status: "rejected" },
  ];
  it("maps status to chip tone", () => {
    expect(draftTone("pending_owner")).toBe("pending");
    expect(draftTone("auto_created")).toBe("confirmed");
    expect(draftTone("received")).toBe("delivered");
    expect(draftTone("rejected")).toBe("rejected");
    expect(draftTone("x")).toBe("other");
  });
  it("groups by SKU with pending groups first", () => {
    const groups = groupDraftsBySku(drafts);
    expect(groups.map((g) => g.sku)).toEqual(["ATTA", "OIL", "RICE"]);
    expect(groups[2].drafts.map((d) => d.id)).toEqual(["3", "1"]);
    expect(groups[2].pendingCount).toBe(1);
  });
  it("bulk approve only takes pending drafts with ids, optionally selected", () => {
    expect(approvableDraftIds(drafts)).toEqual(["2", "3"]);
    expect(approvableDraftIds(drafts, new Set(["3", "1"]))).toEqual(["3"]);
  });
});

describe("nav badges", () => {
  it("counts open drafts, pending orders and low stock", () => {
    const counts = navBadgeCounts({
      drafts: [{ status: "pending_owner" }, { status: "confirmed" }],
      orders: [{ status: "held_for_counter" }, { status: "paid" }, { status: "needs_name" }],
      alerts: [{}, {}, {}],
    });
    expect(counts).toEqual({ shelf: 1, orders: 2, stock: 3 });
    expect(badgeLabel(0)).toBe("");
    expect(badgeLabel(120)).toBe("99+");
    expect(badgeLabel(4)).toBe("4");
  });
});

describe("onboarding", () => {
  it("derives steps from state", () => {
    const steps = onboardingSteps({
      shopProfileSet: true,
      productCount: 3,
      vendorCount: 0,
      channelConnected: false,
      orderCount: 0,
    });
    expect(steps.filter((s) => s.done).map((s) => s.id)).toEqual(["profile", "products"]);
    expect(onboardingProgress(steps)).toEqual({ done: 2, total: 5, complete: false });
    const all = onboardingSteps({ shopProfileSet: true, productCount: 1, vendorCount: 1, channelConnected: true, orderCount: 1 });
    expect(onboardingProgress(all).complete).toBe(true);
  });
});

describe("order line edit text", () => {
  it("builds qty and remove commands", () => {
    expect(qtyEditText("Milk", 3)).toBe("3 Milk");
    expect(qtyEditText("Milk", 0)).toBe("remove Milk");
    expect(qtyEditText("Milk", -1)).toBeNull();
    expect(qtyEditText("", 2)).toBeNull();
    expect(removeLineText(" Soap ")).toBe("remove Soap");
  });
  it("is understood by the existing mid-checkout edit path", () => {
    const stored = [
      { phrase: "milk", gloss: null, qty: 1, unit: null, qtyUnclear: false },
      { phrase: "soap", gloss: null, qty: 1, unit: null, qtyUnclear: false },
    ];
    const removed = applyMidCheckoutEdits({ stored, follow: [], drafts: [], text: removeLineText("soap") as string });
    expect(removed.map((l) => l.phrase)).toEqual(["milk"]);
  });
});
