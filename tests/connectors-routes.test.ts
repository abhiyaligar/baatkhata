import { beforeEach, describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
vi.mock("../lib/sie", async (orig) => (await import("./helpers/transcript")).sieMock((await orig()) as Record<string, unknown>));
let signedIn = true;
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("../lib/owner-auth", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  hasValidOwnerSession: () => signedIn,
}));

import { pathRequiresOwnerAuth } from "../lib/owner-auth";
import { undoLastCatalogueChange } from "../lib/products";
import { getBalance } from "../lib/udhaar";
import { SHOP_ID, resetOrders, sql } from "./helpers/transcript";

const r = (p: string) => import(`../app/api/owner/connectors/${p}/route`);
const url = (q = "") => `http://localhost/x?shop_id=${SHOP_ID}${q}`;

function upload(csv: string | Buffer, extra: Record<string, string> = {}, name = "f.csv"): Request {
  const form = new FormData();
  form.set("file", new File([new Uint8Array(Buffer.from(csv))], name));
  form.set("shop_id", SHOP_ID);
  for (const [k, v] of Object.entries(extra)) form.set(k, v);
  return new Request("http://localhost/x", { method: "POST", body: form });
}

describe("connector routes: auth", () => {
  it("every route path is owner-only", () => {
    for (const path of ["export/stock", "tally", "template", "import/products/preview", "import/products/confirm", "import/udhaar/preview", "import/udhaar/confirm", "status", "download", "google-sheets/sync"]) {
      expect(pathRequiresOwnerAuth(`/api/owner/connectors/${path}`, new URLSearchParams()), path).toBe(true);
    }
  });

  it("returns 401 without an owner session", async () => {
    signedIn = false;
    const g = new Request(url());
    expect((await (await r("export/[kind]")).GET(g, { params: Promise.resolve({ kind: "stock" }) })).status).toBe(401);
    for (const p of ["tally", "template", "status", "download"]) expect((await (await r(p)).GET(g)).status, p).toBe(401);
    for (const p of ["import/products/preview", "import/products/confirm", "import/udhaar/preview", "import/udhaar/confirm", "google-sheets/sync"]) {
      expect((await (await r(p)).POST(upload("a,b\n1,2"))).status, p).toBe(401);
    }
    signedIn = true;
  });

  it("download needs a valid token as well as a session", async () => {
    signedIn = true;
    process.env.OWNER_PIN = "9999";
    const { GET } = await r("download");
    expect((await GET(new Request(url("&token=bad")))).status).toBe(403);
    const { createDownloadToken } = await import("../lib/connectors/generate");
    const token = createDownloadToken({ kind: "export", shop_id: SHOP_ID, export_kind: "stock", format: "csv" })!;
    const ok = await GET(new Request(url(`&token=${token}`)));
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-disposition")).toMatch(/attachment; filename="baatkhata-stock-/);
    delete process.env.OWNER_PIN;
  });
});

describe("connector routes: exports", () => {
  beforeEach(() => {
    signedIn = true;
  });

  it("serves xlsx and csv with correct headers", async () => {
    const { GET } = await r("export/[kind]");
    const ctx = (kind: string) => ({ params: Promise.resolve({ kind }) });
    const x = await GET(new Request(url("&format=xlsx")), ctx("stock"));
    expect(x.headers.get("content-type")).toContain("spreadsheetml");
    expect(x.headers.get("cache-control")).toBe("no-store");
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(Buffer.from(await x.arrayBuffer()) as unknown as ExcelJS.Buffer);
    expect(book.worksheets[0]!.getRow(1).getCell(1).value).toBe("SKU");
    const c = await GET(new Request(url("&format=csv&period=7d")), ctx("sales"));
    expect(c.headers.get("content-type")).toContain("text/csv");
    expect((await GET(new Request(url()), ctx("nope"))).status).toBe(404);
    expect((await GET(new Request(url("&format=pdf")), ctx("stock"))).status).toBe(400);
    expect((await GET(new Request("http://localhost/x?format=csv"), ctx("stock"))).status).toBe(400);
  });

  it("serves tally xml and the product template", async () => {
    const t = await (await r("tally")).GET(new Request(url("&period=7d")));
    expect(t.headers.get("content-type")).toContain("application/xml");
    expect(await t.text()).toContain("<ENVELOPE>");
    const tpl = await (await r("template")).GET(new Request(url("&format=csv")));
    expect((await tpl.text())).toContain("SKU,Name,Price (Rs)");
    const st = await (await r("status")).GET();
    expect((await st.json()).connectors.length).toBeGreaterThan(8);
  });
});

describe("product import", () => {
  beforeEach(async () => {
    signedIn = true;
    await resetOrders();
  });
  const count = async () => Number((await sql(`SELECT count(*)::int AS n FROM products WHERE shop_id = $1`, [SHOP_ID]))[0]!.n);

  it("previews without writing, then confirm writes adds and updates and undo works", async () => {
    const existing = (await sql(`SELECT sku, price_paise, on_hand FROM products WHERE shop_id = $1 ORDER BY sku LIMIT 1`, [SHOP_ID]))[0]!;
    const sku = String(existing.sku);
    const csv = [
      "SKU,Name,Price (Rs),Cost (Rs),On hand,Unit",
      `ZZ-NEW-1,Test Import One,12.50,10,7,pcs`,
      `${sku},,99.99,,${Number(existing.on_hand) + 5},`,
      `ZZ-NEW-1,Duplicate,5,,,`,
      `ZZ-BAD,Bad Price,abc,,,`,
      `,No Sku,5,,,`,
    ].join("\n");
    const before = await count();
    const logsBefore = Number((await sql(`SELECT count(*)::int AS n FROM action_log`))[0]!.n);
    const stockBefore = Number((await sql(`SELECT count(*)::int AS n FROM stock_ledger`))[0]!.n);

    const preview = await (await r("import/products/preview")).POST(upload(csv));
    const body = await preview.json();
    expect(preview.status).toBe(200);
    expect(body.adds).toHaveLength(1);
    expect(body.updates).toEqual([{ row: 3, sku, changed: ["price", "on_hand"] }]);
    expect(body.errors.map((e: { row: number }) => e.row)).toEqual([4, 5, 6]);
    expect(await count()).toBe(before);
    expect(Number((await sql(`SELECT count(*)::int AS n FROM action_log`))[0]!.n)).toBe(logsBefore);
    expect(Number((await sql(`SELECT count(*)::int AS n FROM stock_ledger`))[0]!.n)).toBe(stockBefore);

    const noConfirm = await (await r("import/products/confirm")).POST(upload(csv));
    expect(noConfirm.status).toBe(400);
    expect(await count()).toBe(before);

    const done = await (await r("import/products/confirm")).POST(upload(csv, { confirm: "yes" }));
    expect(await done.json()).toMatchObject({ added: 1, updated: 1, failed: [] });
    expect(await count()).toBe(before + 1);
    const created = (await sql(`SELECT price_paise, on_hand, cost_paise FROM products WHERE sku = 'ZZ-NEW-1'`))[0]!;
    expect(created).toMatchObject({ price_paise: 1250, cost_paise: 1000 });
    expect(Number(created.on_hand)).toBe(7);
    const updated = (await sql(`SELECT price_paise, on_hand FROM products WHERE sku = $1`, [sku]))[0]!;
    expect(updated.price_paise).toBe(9999);
    // Stock changes are in the ledger.
    expect(Number((await sql(`SELECT delta FROM stock_ledger WHERE reason = 'owner_adjust' ORDER BY created_at DESC LIMIT 1`))[0]!.delta)).toBe(5);
    expect(Number((await sql(`SELECT count(*)::int AS n FROM stock_ledger WHERE reason = 'seed' AND delta = 7`))[0]!.n)).toBeGreaterThanOrEqual(1);

    // Undo steps back through the import: the price update, then the bulk add.
    await undoLastCatalogueChange(SHOP_ID);
    expect(Number((await sql(`SELECT price_paise FROM products WHERE sku = $1`, [sku]))[0]!.price_paise)).toBe(Number(existing.price_paise));
    await undoLastCatalogueChange(SHOP_ID);
    expect((await sql(`SELECT active FROM products WHERE sku = 'ZZ-NEW-1'`))[0]!.active).toBe(false);
  });

  it("supports manual column mapping and rejects unknown columns", async () => {
    const csv = "Code2,Item Label,Rate here\nZZ-MAP-1,Mapped Item,3\n";
    const none = await (await (await r("import/products/preview")).POST(upload(csv))).json();
    expect(none.unmapped_required.length).toBeGreaterThan(0);
    const mapping = JSON.stringify({ sku: "Code2", name: "Item Label", price: "Rate here" });
    const ok = await (await (await r("import/products/preview")).POST(upload(csv, { mapping }))).json();
    expect(ok.adds).toHaveLength(1);
    const bad = await (await r("import/products/preview")).POST(upload(csv, { mapping: JSON.stringify({ sku: "Nope" }) }));
    expect(bad.status).toBe(400);
  });

  it("rejects oversize uploads", async () => {
    const big = await (await r("import/products/preview")).POST(upload(Buffer.alloc(5 * 1024 * 1024 + 10, 97)));
    expect(big.status).toBe(413);
  });
});

describe("udhaar file import", () => {
  beforeEach(async () => {
    signedIn = true;
    await resetOrders();
  });
  async function customer(name: string, phone: string | null) {
    return String((await sql(`INSERT INTO customers (shop_id, name, phone, language) VALUES ($1, $2, $3, 'en') RETURNING id`, [SHOP_ID, name, phone]))[0]!.id);
  }
  const rows = async () => Number((await sql(`SELECT count(*)::int AS n FROM customer_ledger`))[0]!.n);

  it("guesses columns, matches by phone then name, flags fuzzy and ambiguous, and writes nothing on preview", async () => {
    const asha = await customer("Asha Devi", "+91 98765 00001");
    await customer("Ravi Kumar", null);
    await customer("Sunil Shah", "9000000009");
    await customer("Sunil Shah", "9000000008");
    const csv = [
      "Customer Name,Mobile Number,You Gave,You Got,Date,Note",
      "Asha D,9876500001,500,,01/03/2026,rice",
      "Asha D,9876500001,,200,05/03/2026,",
      "ravi kumar,,300,,2026-03-02,",
      "Ravee Kumar,,100,,,",
      "Sunil Shah,,50,,,",
      "Brand New,9111111111,75.50,,,",
    ].join("\n");
    const before = await rows();
    const preview = await (await (await r("import/udhaar/preview")).POST(upload(csv))).json();
    expect(await rows()).toBe(before);
    expect(preview.notice).toMatch(/not confirmed/);
    expect(preview.mapping).toMatchObject({ name: "Customer Name", phone: "Mobile Number", gave: "You Gave", got: "You Got" });
    const by = Object.fromEntries(preview.parties.map((p: { name: string }) => [p.name, p]));
    expect(by["Asha D"]).toMatchObject({ status: "matched", how: "phone", entries: 2 });
    expect(by["Asha D"].customer.customer_id).toBe(asha);
    expect(by["ravi kumar"]).toMatchObject({ status: "fuzzy", how: "name" });
    expect(by["ravi kumar"].candidates).toHaveLength(1);
    expect(by["Ravee Kumar"].status).toBe("fuzzy");
    expect(by["Sunil Shah"].status).toBe("ambiguous");
    expect(by["Brand New"].status).toBe("new");
  });

  it("confirm writes via udhaar helpers, skips unresolved parties, and refuses a double confirm", async () => {
    const asha = await customer("Asha Devi", "9876500001");
    await customer("Sunil Shah", "9000000009");
    await customer("Sunil Shah", "9000000008");
    const csv = ["Name,Phone,Amount,Type,Date", "Asha Devi,9876500001,500,credit,01/03/2026", "Asha Devi,9876500001,200,payment,05/03/2026", "Sunil Shah,,50,credit,", "New Person,9222222222,40,credit,"].join("\n");
    const run = async () => (await r("import/udhaar/confirm")).POST(upload(csv, { confirm: "yes" }));
    const first = await run();
    const result = await first.json();
    expect(first.status).toBe(200);
    expect(result).toMatchObject({ credits: 2, payments: 1, customers_created: 1, skipped_parties: 1, failed: [] });
    expect((await getBalance(SHOP_ID, asha)).balance_paise).toBe(30000);
    const created = (await sql(`SELECT id FROM customers WHERE name = 'New Person'`))[0]!;
    expect((await getBalance(SHOP_ID, String(created.id))).balance_paise).toBe(4000);
    const second = await run();
    expect(second.status).toBe(409);
    expect(await rows()).toBe(3);
    expect(Number((await sql(`SELECT count(*)::int AS n FROM action_log WHERE action = 'udhaar_file_import'`))[0]!.n)).toBe(1);
  });

  it("lets a skipped party be finished by re-running the same file, without doubling written rows", async () => {
    const asha = await customer("Asha Devi", "9876500001");
    const sunil = await customer("Sunil Shah", "9000000009");
    await customer("Sunil Shah", "9000000008");
    const csv = ["Name,Phone,Amount,Type", "Asha Devi,9876500001,500,credit", "Sunil Shah,,50,credit", "New Person,9222222222,40,credit", "New Person,9222222222,10,credit"].join("\n");
    const confirm = async (resolutions?: Record<string, string>) =>
      (await r("import/udhaar/confirm")).POST(upload(csv, { confirm: "yes", ...(resolutions ? { resolutions: JSON.stringify(resolutions) } : {}) }));
    const first = await (await confirm()).json();
    expect(first).toMatchObject({ credits: 3, skipped_parties: 1 });
    const preview = await (await (await r("import/udhaar/preview")).POST(upload(csv))).json();
    const key = preview.parties.find((p: { name: string }) => p.name === "Sunil Shah").key;
    const second = await confirm({ [key]: sunil });
    expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({ credits: 1, customers_created: 0 });
    expect((await getBalance(SHOP_ID, asha)).balance_paise).toBe(50000);
    expect((await getBalance(SHOP_ID, sunil)).balance_paise).toBe(5000);
    expect(await sql(`SELECT id FROM customers WHERE name = 'New Person'`)).toHaveLength(1);
    expect((await confirm({ [key]: sunil })).status).toBe(409);
  });

  it("reads unpaid as money owed, not a payment", async () => {
    await customer("Asha Devi", "9876500001");
    const csv = "Name,Phone,Amount,Type\nAsha Devi,9876500001,100,Unpaid\n";
    const preview = await (await (await r("import/udhaar/preview")).POST(upload(csv))).json();
    expect(preview.credit_paise).toBe(10000);
    expect(preview.payment_paise).toBe(0);
  });

  it("warns in the preview that file dates are not kept as entry dates", async () => {
    const preview = await (await (await r("import/udhaar/preview")).POST(upload("Name,Amount\nA,5\n"))).json();
    expect(preview.notice).toMatch(/import time/);
  });

  it("applies the owner's resolution for an ambiguous party and rejects ids that were not suggested", async () => {
    const a = await customer("Sunil Shah", "9000000009");
    await customer("Sunil Shah", "9000000008");
    const csv = "Name,Amount\nSunil Shah,90\n";
    const preview = await (await (await r("import/udhaar/preview")).POST(upload(csv))).json();
    const key = preview.parties[0].key;
    const bad = await (await r("import/udhaar/confirm")).POST(upload(csv, { confirm: "yes", resolutions: JSON.stringify({ [key]: "00000000-0000-4000-8000-000000000000" }) }));
    expect(bad.status).toBe(400);
    const ok = await (await r("import/udhaar/confirm")).POST(upload(csv, { confirm: "yes", resolutions: JSON.stringify({ [key]: a }) }));
    expect((await ok.json()).credits).toBe(1);
    expect((await getBalance(SHOP_ID, a)).balance_paise).toBe(9000);
  });

  it("reports unmappable files instead of guessing", async () => {
    const preview = await (await (await r("import/udhaar/preview")).POST(upload("foo,bar\n1,2\n"))).json();
    expect(preview.entries).toBe(0);
    expect(preview.errors[0].message).toMatch(/Map a customer/);
    const manual = await (await (await r("import/udhaar/preview")).POST(upload("foo,bar\nAnil,250\n", { mapping: JSON.stringify({ name: "foo", amount: "bar" }) }))).json();
    expect(manual.entries).toBe(1);
  });
});
