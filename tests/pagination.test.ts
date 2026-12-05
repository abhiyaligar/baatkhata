import { beforeEach, describe, expect, it, vi } from "vitest";

const queryMock = vi.fn();
vi.mock("../lib/db", () => ({ getPool: () => ({ query: queryMock }) }));

import { likePattern, pageResult, parsePageParams, wantsPage } from "../lib/pagination";
import { pageFromServer, paginate } from "../lib/table-view";
import { listProductsPage } from "../lib/products";
import { listUnmatchedPage } from "../lib/owner-learning";
import { countCustomers, listCustomers } from "../lib/customers";
import { countOrders, listOrders } from "../lib/orders";
import { countActivity, listActivity } from "../lib/owner-ops";

const SHOP = "11111111-1111-4111-8111-111111111111";
const params = (qs: string) => new URLSearchParams(qs);

describe("parsePageParams", () => {
  it("uses defaults when absent", () => {
    expect(parsePageParams(params(""))).toEqual({ limit: 25, offset: 0 });
  });
  it("clamps limit to 1..max and offset to >= 0", () => {
    expect(parsePageParams(params("limit=100000&offset=-5"))).toEqual({ limit: 100, offset: 0 });
    expect(parsePageParams(params("limit=0"))).toEqual({ limit: 1, offset: 0 });
    expect(parsePageParams(params("limit=50&offset=200"))).toEqual({ limit: 50, offset: 200 });
  });
  it("falls back on junk input and honours options", () => {
    expect(parsePageParams(params("limit=abc&offset=1.5"))).toEqual({ limit: 25, offset: 0 });
    expect(parsePageParams(params("limit=500"), { maxLimit: 200, defaultLimit: 10 }).limit).toBe(200);
    expect(parsePageParams(params(""), { defaultLimit: 10 }).limit).toBe(10);
  });
  it("wantsPage and pageResult", () => {
    expect(wantsPage(params("shop_id=x"))).toBe(false);
    expect(wantsPage(params("limit=10"))).toBe(true);
    expect(pageResult([1], 9, { limit: 1, offset: 3 })).toEqual({ items: [1], total: 9, limit: 1, offset: 3 });
  });
  it("escapes LIKE wildcards", () => {
    expect(likePattern(" 50%_a ")).toBe("%50\\%\\_a%");
  });
});

describe("paginate edges", () => {
  it("handles empty lists and out of range pages", () => {
    expect(paginate([], 3, 10)).toMatchObject({ page: 1, pageCount: 1, total: 0, from: 0, to: 0 });
    expect(paginate([1, 2, 3], 99, 2)).toMatchObject({ page: 2, rows: [3], from: 3, to: 3 });
  });
  it("pageFromServer maps limit/offset to a page", () => {
    expect(pageFromServer(260, 25, 250, 10)).toMatchObject({ page: 11, pageCount: 11, from: 251, to: 260 });
    expect(pageFromServer(0, 25, 0, 0)).toMatchObject({ page: 1, from: 0, to: 0 });
  });
});

describe("DB list functions pass LIMIT/OFFSET and return totals", () => {
  beforeEach(() => queryMock.mockReset());

  it("listProductsPage", async () => {
    queryMock.mockResolvedValueOnce({ rows: [{ total: 300 }] }).mockResolvedValueOnce({ rows: [] });
    const out = await listProductsPage(SHOP, { limit: 25, offset: 50, q: "dal" });
    expect(out).toEqual({ items: [], total: 300 });
    const [sql, args] = queryMock.mock.calls[1]!;
    expect(sql).toContain("LIMIT $3 OFFSET $4");
    expect(args).toEqual([SHOP, "%dal%", 25, 50]);
  });

  it("listUnmatchedPage groups in SQL with LIMIT/OFFSET and exact total", async () => {
    const at = new Date("2026-01-01T00:00:00Z");
    queryMock.mockResolvedValueOnce({
      rows: [{ phrase: "meetha soda", count: 3, last_seen: at, has_no_match: true, total: 4000 }],
    });
    const out = await listUnmatchedPage(SHOP, { limit: 10, offset: 20 });
    expect(out.total).toBe(4000);
    expect(out.items).toEqual([{ phrase: "meetha soda", count: 3, last_seen: at.toISOString(), kind: "no_match" }]);
    const [sql, args] = queryMock.mock.calls[0]!;
    expect(sql).toContain("GROUP BY 1");
    expect(sql).toContain("LIMIT $2 OFFSET $3");
    expect(sql).not.toContain("LIMIT 2000");
    expect(args).toEqual([SHOP, 10, 20]);
  });

  it("listUnmatchedPage counts separately when the offset is past the end", async () => {
    queryMock.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ total: 12 }] });
    expect(await listUnmatchedPage(SHOP, { limit: 10, offset: 50 })).toEqual({ items: [], total: 12 });
  });

  it("listCustomers and countCustomers", async () => {
    queryMock.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ total: 7 }] });
    await listCustomers(SHOP, false, { limit: 10, offset: 20 });
    expect(queryMock.mock.calls[0]![0]).toContain("LIMIT $2 OFFSET $3");
    expect(queryMock.mock.calls[0]![1]).toEqual([SHOP, 10, 20]);
    expect(await countCustomers(SHOP)).toBe(7);
  });

  it("listActivity and countActivity", async () => {
    queryMock.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ total: 120 }] });
    await listActivity(SHOP, { limit: 50, offset: 100 });
    expect(queryMock.mock.calls[0]![1]).toEqual([SHOP, 50, 100]);
    expect(await countActivity(SHOP)).toBe(120);
  });

  it("listCustomers searches and sorts through whitelisted SQL", async () => {
    queryMock.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ total: 2 }] });
    await listCustomers(SHOP, true, { limit: 10, offset: 0 }, { q: "ra_m", sort: "phone; DROP TABLE x", dir: "desc" });
    const [sql, args] = queryMock.mock.calls[0]!;
    expect(sql).toContain("ILIKE $2");
    expect(sql).toContain("ORDER BY lower(name) DESC");
    expect(sql).not.toContain("DROP");
    expect(sql).toContain("LIMIT $3 OFFSET $4");
    expect(args).toEqual([SHOP, "%ra\\_m%", 10, 0]);
    expect(await countCustomers(SHOP, true, { q: "ra_m" })).toBe(2);
    expect(queryMock.mock.calls[1]![1]).toEqual([SHOP, "%ra\\_m%"]);
  });

  it("listOrders and countOrders filter by status and search with LIMIT/OFFSET", async () => {
    queryMock.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ total: 400 }] });
    await listOrders(SHOP, { limit: 25, offset: 50 }, { q: "dal", status: "held_for_counter" });
    const [sql, args] = queryMock.mock.calls[0]!;
    expect(sql).toContain("o.status = $2");
    expect(sql).toContain("LIMIT $4 OFFSET $5");
    expect(args).toEqual([SHOP, "held_for_counter", "%dal%", 25, 50]);
    expect(await countOrders(SHOP, { status: "all" })).toBe(400);
    expect(queryMock.mock.calls[1]![1]).toEqual([SHOP]);
  });
});
