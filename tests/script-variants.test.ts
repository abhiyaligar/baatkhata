import { describe, expect, it, vi } from "vitest";
import {
  cleanVariant,
  generateScriptVariants,
  missingVariantLangs,
  withScriptVariants,
} from "../lib/agent/script-variants";
import { backfillScriptVariants } from "../lib/agent/script-variants-backfill";

const OUT: Record<string, string> = {
  hi: "लक्स सोप",
  kn: "ಲಕ್ಸ್ ಸೋಪ್",
  ta: "லக்ஸ் சோப்",
  te: "లక్స్ సోప్",
  ml: "ലക്സ് സോപ്പ്",
};
const LANG_OF: Record<string, string> = { Hindi: "hi", Kannada: "kn", Tamil: "ta", Telugu: "te", Malayalam: "ml" };
const gen = vi.fn(async (_model: string, prompt: string) => OUT[LANG_OF[/in (\w+) script/.exec(prompt)![1]!]!]!);

describe("script variants", () => {
  it("spells the name with the chat model and strips sizes first", async () => {
    gen.mockClear();
    const out = await generateScriptVariants("Lux soap 100g", { generate: gen });
    expect(out).toEqual(OUT);
    const [model, prompt] = gen.mock.calls[0]!;
    expect(model).toBe("google/gemma-4-31B-it:h100-96k-hires-out8k-no-spec");
    expect(prompt).toContain('"Lux soap"');
    expect(prompt).not.toContain("100g");
  });

  it("reports gate rejections and keeps nothing for them", async () => {
    const translated = async () => "சோப்பு";
    const res = await withScriptVariants("Lux soap", [], { generate: translated, langs: ["ta"], log: () => {} });
    expect(res.added).toEqual([]);
    expect(res.rejected[0]).toMatchObject({ lang: "ta", text: "சோப்பு" });
  });

  it("rejects unchanged Latin, empty and wrong-script output", () => {
    expect(cleanVariant("Sugar", "hi", "Sugar")).toBeNull();
    expect(cleanVariant("Cheeni", "hi", "Sugar")).toBeNull();
    expect(cleanVariant("", "kn", "Sugar")).toBeNull();
    expect(cleanVariant("चीनी", "kn", "Sugar")).toBeNull();
    expect(cleanVariant(' "ಶುಗರ್" ', "kn", "Sugar")).toBe("ಶುಗರ್");
  });

  it("falls back to the second chat model and survives total failure", async () => {
    const calls: string[] = [];
    const flaky = async (model: string) => {
      calls.push(model);
      if (model.startsWith("google/")) throw new Error("MODEL_NOT_FOUND");
      return "लक्स सोप";
    };
    const out = await generateScriptVariants("Lux soap", { generate: flaky, langs: ["hi"], log: () => {} });
    expect(out.hi).toBe("लक्स सोप");
    expect(calls).toEqual(["google/gemma-4-31B-it:h100-96k-hires-out8k-no-spec", "Qwen/Qwen3.5-4B"]);
    const down = async () => {
      throw new Error("down");
    };
    expect(await generateScriptVariants("Sugar", { generate: down, log: () => {} })).toEqual({});
    const kept = await withScriptVariants("Sugar", ["cheeni"], { generate: down, log: () => {} });
    expect(kept).toEqual({ aliases: ["cheeni"], added: [], rejected: [] });
  });

  it("only generates scripts that are missing", async () => {
    expect(missingVariantLangs(["Lux soap", "लक्स सोप"])).toEqual(["kn", "ta", "te", "ml"]);
    const res = await withScriptVariants("Lux soap", ["लक्स सोप"], { generate: gen });
    expect(res.added).toHaveLength(4);
  });
});

describe("backfill", () => {
  it("is idempotent and supports dry-run", async () => {
    const products = [{ id: "1", sku: "S1", name: "Lux soap", aliases: ["laks"] }];
    const db = {
      query: vi.fn(async (sql: string, params?: unknown[]) => {
        if (sql.startsWith("SELECT")) return { rows: products.map((p) => ({ ...p })) };
        products[0]!.aliases = params![1] as string[];
        return { rows: [] };
      }),
    };
    const encodeFn = vi.fn(async (_m: string, phrases: string[]) => phrases.map(() => [1, 0]));
    const opts = { generate: gen, encodeFn, log: () => {} };
    const dry = await backfillScriptVariants(db, { ...opts, dryRun: true });
    const lines: string[] = [];
    const bad = await backfillScriptVariants(db, { ...opts, dryRun: true, generate: async () => "சோப்பு", log: (m) => lines.push(m) });
    expect(bad.rejected).toBe(1);
    expect(lines.some((l) => /^rejected: S1 ta "சோப்பு" \(similarity 0\.\d\d/.test(l))).toBe(true);
    expect(dry.updated).toBe(1);
    expect(dry.rejected).toBe(0);
    expect(db.query.mock.calls.some(([s]) => String(s).startsWith("UPDATE"))).toBe(false);
    expect((await backfillScriptVariants(db, opts)).updated).toBe(1);
    expect(products[0]!.aliases).toHaveLength(6);
    const again = await backfillScriptVariants(db, opts);
    expect(again).toMatchObject({ updated: 0, skipped: 1 });
    expect(encodeFn).toHaveBeenCalledTimes(1);
  });

  it("generates variants and encodes the embedding for a new product with none (migration 022)", async () => {
    const products = [{ id: "1", shop_id: "s", sku: "SOAP-LUX-NEW", name: "Lux soap 100g", aliases: ["lux", "लक्स सोप"], has_embedding: false }];
    const updates: unknown[][] = [];
    const db = {
      query: vi.fn(async (sql: string, params?: unknown[]) => {
        if (sql.startsWith("SELECT")) return { rows: products.map((p) => ({ ...p })) };
        updates.push(params!);
        products[0]!.aliases = params![1] as string[];
        products[0]!.has_embedding = true;
        return { rows: [] };
      }),
    };
    const encodeFn = vi.fn(async (_m: string, phrases: string[]) => phrases.map(() => [1, 0]));
    const res = await backfillScriptVariants(db, { generate: gen, encodeFn, log: () => {}, revalidate: true });
    expect(res.updated).toBe(1);
    expect(updates).toHaveLength(1);
    expect(String(updates[0]![2])).toMatch(/^\[/);
    // The hand-written Hindi alias stays; Kannada, Tamil, Telugu and Malayalam are added.
    expect(products[0]!.aliases).toContain("लक्स सोप");
    expect(products[0]!.aliases).toEqual(expect.arrayContaining([OUT.kn, OUT.ta, OUT.te, OUT.ml]));
  });

  it("still encodes a product with no embedding when no variant can be added", async () => {
    const products = [{ id: "1", shop_id: "s", sku: "NEW", name: "Lux soap", aliases: Object.values(OUT), has_embedding: false }];
    const db = {
      query: vi.fn(async (sql: string, params?: unknown[]) => {
        if (sql.startsWith("SELECT")) return { rows: products.map((p) => ({ ...p })) };
        products[0]!.has_embedding = params != null;
        return { rows: [] };
      }),
    };
    const encodeFn = vi.fn(async (_m: string, phrases: string[]) => phrases.map(() => [1, 0]));
    const res = await backfillScriptVariants(db, { generate: gen, encodeFn, log: () => {} });
    expect(res).toMatchObject({ updated: 1, skipped: 0 });
    expect(encodeFn).toHaveBeenCalledTimes(1);
    expect(await backfillScriptVariants(db, { generate: gen, encodeFn, log: () => {} })).toMatchObject({ updated: 0, skipped: 1 });
  });
});
