/**
 * Migration 022: ~200 more kirana SKUs, 100 vendors and 100 demo customers on top of the 21-SKU seed.
 * Transcript harness (tests/helpers/transcript.ts) applies migrations, the seed, then 022 again, the way
 * production boots a seeded database.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SHOP_ID, database, resetOrders, sql, startChat } from "./helpers/transcript";
import { verifyPassword } from "../lib/customer-auth";
import { orderQuickStaples } from "../lib/quick-staples";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
vi.mock("../lib/sie", async (orig) => (await import("./helpers/transcript")).sieMock(await orig()));

const MIGRATION = readFileSync(path.join(__dirname, "..", "db", "migrations", "022_catalogue_expansion_150.sql"), "utf8");
const REBASE = readFileSync(path.join(__dirname, "..", "db", "migrations", "023_rebase_catalogue_sales_history.sql"), "utf8");
const SEED_SKUS = [
  "ATTA-5", "ATTA-FORTUNE", "BISCUIT", "BISCUIT-GD", "BRUSH", "BRUSH-ORALB", "COLGATE-RED", "DAL-1", "DAL-MTR", "MAGGI-12",
  "MILK-1L", "MILK-MD", "NOODLES-YIPPEE", "OIL-MUST", "OIL-SUN", "RICE-1", "RICE-DAAWAT", "SOAP-DOVE", "SOAP-LUX", "SUGAR-1", "TEA-TATA",
];

async function orders() {
  return (await import("../lib/orders")) as unknown as { handleInbound: Parameters<typeof startChat>[0] };
}

const count = async (text: string, params: unknown[] = []) => Number((await sql(text, params))[0]!.n);

beforeEach(async () => {
  await resetOrders();
});

describe("migration 022 data", () => {
  it("adds 202 SKUs, keeps the 21 seed SKUs, and every on_hand equals its ledger", async () => {
    expect(await count(`SELECT count(*)::int AS n FROM products WHERE shop_id = $1 AND active`, [SHOP_ID])).toBe(223);
    expect(await count(`SELECT count(*)::int AS n FROM products WHERE id::text LIKE '66666666-%'`)).toBe(202);
    const seed = await sql(`SELECT sku, id::text AS id FROM products WHERE sku = ANY($1::text[])`, [SEED_SKUS]);
    expect(seed).toHaveLength(21);
    expect(seed.every((row) => !String(row.id).startsWith("66666666"))).toBe(true);
    for (const sku of SEED_SKUS) expect(MIGRATION).not.toContain(`'${sku}'`);
    const ledger = await sql(
      `SELECT p.sku FROM products p LEFT JOIN stock_ledger l ON l.product_id = p.id AND l.reason = 'seed'
       GROUP BY p.id, p.sku, p.on_hand HAVING p.on_hand <> coalesce(sum(l.delta), 0)`,
    );
    expect(ledger).toEqual([]);
  });

  it("links every new SKU to one of 100 new vendors, sets cost near 85% and an askable substitute group", async () => {
    expect(await count(`SELECT count(*)::int AS n FROM suppliers WHERE shop_id = $1`, [SHOP_ID])).toBe(101);
    expect(await count(`SELECT count(*)::int AS n FROM suppliers WHERE id::text LIKE '77777777-%' AND active`)).toBe(100);
    expect(
      await count(
        `SELECT count(*)::int AS n FROM suppliers s WHERE s.id::text LIKE '77777777-%'
         AND NOT EXISTS (SELECT 1 FROM products p WHERE p.supplier_id = s.id)`,
      ),
    ).toBe(0);
    expect(
      await count(
        `SELECT count(*)::int AS n FROM products WHERE id::text LIKE '66666666-%'
         AND (supplier_id::text NOT LIKE '77777777-%' OR cost_paise IS NULL OR abs(cost_paise - price_paise * 0.85) > 1)`,
      ),
    ).toBe(0);
    // A substitute group with one member could never offer a substitute: every group 022 uses has siblings.
    // (The seed's "sugar" group is still Madhur alone, so "1 sugar" keeps adding it without a question.)
    const lonely = await sql(
      `SELECT substitute_group FROM products WHERE shop_id = $1 AND active AND substitute_group IN (
         SELECT substitute_group FROM products WHERE id::text LIKE '66666666-%')
       GROUP BY substitute_group HAVING count(*) < 2`,
      [SHOP_ID],
    );
    expect(lonely).toEqual([]);
  });

  it("is idempotent and its demo customers can never sign in", async () => {
    const db = await database();
    const before = await sql(
      `SELECT (SELECT count(*) FROM products)::int AS p, (SELECT count(*) FROM stock_ledger)::int AS l,
              (SELECT count(*) FROM sales_daily)::int AS s, (SELECT count(*) FROM suppliers)::int AS v`,
    );
    // resetOrders clears customers; applying the migration again restores them and changes nothing else.
    await db.exec(MIGRATION);
    await db.exec(MIGRATION);
    // Applying 022 again puts its fixed-date history back; 023 moves it forward (the order production ran them).
    await db.exec(REBASE);
    const after = await sql(
      `SELECT (SELECT count(*) FROM products)::int AS p, (SELECT count(*) FROM stock_ledger)::int AS l,
              (SELECT count(*) FROM sales_daily)::int AS s, (SELECT count(*) FROM suppliers)::int AS v`,
    );
    expect(after).toEqual(before);
    const customers = await sql(`SELECT email, password_hash FROM customers WHERE id::text LIKE '88888888-%'`);
    expect(customers).toHaveLength(100);
    expect(customers.every((row) => String(row.email).endsWith("@baatkhata.invalid"))).toBe(true);
    expect(customers.some((row) => verifyPassword("password", String(row.password_hash)))).toBe(false);
  });

  it("quick staples stay the everyday eight, not the first SKUs A to Z", async () => {
    const { getShop } = await import("../lib/orders");
    const shop = (await getShop(SHOP_ID)) as { products: Array<{ sku: string; aliases: string[]; substitute_group: string | null; on_hand: number }> };
    const ordered = orderQuickStaples(
      shop.products.map((row) => ({ sku: row.sku, aliases: row.aliases, substituteGroup: row.substitute_group, onHand: row.on_hand })),
    );
    // RICE-1 is out of stock in the seed, so Daawat stands in for rice.
    expect(ordered.slice(0, 8).map((row) => row.sku)).toEqual([
      "MILK-1L", "ATTA-5", "RICE-DAAWAT", "DAL-1", "SUGAR-1", "TEA-TATA", "BISCUIT", "MAGGI-12",
    ]);
    expect(ordered).toHaveLength(shop.products.filter((row) => row.on_hand > 0).length + shop.products.filter((row) => row.on_hand <= 0).length);
  });
});

describe("matching with the larger catalogue", () => {
  it.each([
    ["2 maggi", "2 x Maggi 12-pack (accept)"],
    ["1 colgate", "1 x Colgate Red 200g (accept)"],
    ["1 colgate maxfresh", "1 x Colgate MaxFresh Gel 150g (accept)"],
    ["1 dove", "1 x Dove Beauty Bar (accept)"],
    ["1 dove shampoo", "1 x Dove Hair Fall Rescue Shampoo 180ml (accept)"],
    ["1 milk", "1 x Amul Taaza milk 1L (accept)"],
    ["1 toothbrush", "1 x Colgate Soft Toothbrush (accept)"],
    ["1 bru", "1 x Bru Instant Coffee 100g (accept)"],
    ["1 surf excel", "1 x Surf Excel Easy Wash Powder 1kg (accept)"],
    ["2 kurkure", "2 x Kurkure Masala Munch 90g (accept)"],
    ["1 haldi", "1 x Tata Sampann Haldi Powder 200g (accept)"],
    ["1 lal mirch", "1 x Tata Sampann Red Chilli Powder 200g (accept)"],
    ["1 tata salt", "1 x Tata Salt 1kg (accept)"],
    ["1 sona masoori", "1 x Sona Masoori Rice 1kg (accept)"],
  ])("%s", async (text, line) => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    expect((await chat.say(text)).cart).toEqual([line]);
  });

  it.each([
    ["1 namak", /Tata Salt 1kg/, /Aashirvaad Iodised Salt 1kg/],
    ["1 salt", /Tata Salt 1kg/, /Aashirvaad Iodised Salt 1kg/],
    ["2 ande", /Eggs 6 pack/, /Eggs 12 pack/],
    ["1 shampoo", /Clinic Plus/, /Head & Shoulders/],
    ["1 ghee", /Amul Pure Ghee/, /Gowardhan Ghee/],
    ["1 bread", /Britannia White Bread/, /Britannia Brown Bread/],
    ["1 detergent", /Ariel/, /Rin/],
    ["1 oil", /Dhara Kachi Ghani Mustard Oil/, /Engine Mustard Oil/],
  ])("generic %s asks which one", async (text, a, b) => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    const turn = await chat.say(text);
    expect(turn.status).toBe("needs_clarification");
    expect(turn.reply).toMatch(a);
    expect(turn.reply).toMatch(b);
  });

  it("an Indic generic word is the category, not a sound-alike: பால் is milk, not foil or jaggery", async () => {
    const { matchPhrases } = await import("../lib/agent/match");
    const run = ((text: string, params?: unknown[]) => sql(text, params ?? [])) as never;
    const [milk, oil, dal] = await matchPhrases(SHOP_ID, ["பால்", "तेल", "பருப்பு"], run);
    expect(milk!.product?.sku).toBe("MILK-1L");
    expect(oil!.kind).toBe("ask");
    expect(oil!.candidates.every((row) => row.product.substituteGroup === "oil")).toBe(true);
    expect(dal!.candidates.every((row) => row.product.substituteGroup === "dal")).toBe(true);
  });

  it("a new product with no embedding still matches through its aliases", async () => {
    await sql(`UPDATE products SET embedding = NULL WHERE sku = 'SOAP-SANTOOR'`);
    try {
      const { handleInbound } = await orders();
      const chat = await startChat(handleInbound);
      expect((await chat.say("2 santoor sabun")).cart).toEqual(["2 x Santoor Sandal & Turmeric Soap 100g (accept)"]);
    } finally {
      await sql(`UPDATE products SET embedding = (SELECT embedding FROM products WHERE sku = 'SOAP-LUX') WHERE sku = 'SOAP-SANTOOR'`);
    }
  });
});
