import { describe, expect, it, vi } from "vitest";
import {
  cleanVariant,
  generateScriptVariants,
  missingVariantLangs,
  withScriptVariants,
} from "../lib/agent/script-variants";
import { backfillScriptVariants } from "../lib/agent/script-variants-backfill";

const OUT: Record<string, string> = {
  hi: "चीनी",
  kn: "ಸಕ್ಕರೆ",
  ta: "சர்க்கரை",
  te: "చక్కెర",
  ml: "പഞ്ചസാര",
};
const gen = vi.fn(async (_model: string, prompt: string) => OUT[/^<2(\w+)>/.exec(prompt)![1]!]!);

describe("script variants", () => {
  it("generates one variant per language with the MADLAD prompt", async () => {
    gen.mockClear();
    const out = await generateScriptVariants("Sugar", { generate: gen });
    expect(out).toEqual(OUT);
    expect(gen).toHaveBeenCalledWith("google/madlad400-3b-mt", "<2kn> Sugar", expect.anything());
  });

  it("rejects unchanged Latin, empty and wrong-script output", () => {
    expect(cleanVariant("Sugar", "hi", "Sugar")).toBeNull();
    expect(cleanVariant("Cheeni", "hi", "Sugar")).toBeNull();
    expect(cleanVariant("", "kn", "Sugar")).toBeNull();
    expect(cleanVariant("चीनी", "kn", "Sugar")).toBeNull();
    expect(cleanVariant(' "ಸಕ್ಕರೆ" ', "kn", "Sugar")).toBe("ಸಕ್ಕರೆ");
  });

  it("falls back to the second translator and survives total failure", async () => {
    const calls: string[] = [];
    const flaky = async (model: string) => {
      calls.push(model);
      if (model.startsWith("google/")) throw new Error("MODEL_NOT_FOUND");
      return "चीनी";
    };
    const out = await generateScriptVariants("Sugar", { generate: flaky, langs: ["hi"], log: () => {} });
    expect(out.hi).toBe("चीनी");
    expect(calls).toEqual(["google/madlad400-3b-mt", "tencent/Hy-MT2-1.8B"]);
    const down = async () => {
      throw new Error("down");
    };
    expect(await generateScriptVariants("Sugar", { generate: down, log: () => {} })).toEqual({});
    const kept = await withScriptVariants("Sugar", ["cheeni"], { generate: down, log: () => {} });
    expect(kept).toEqual({ aliases: ["cheeni"], added: [] });
  });

  it("only generates scripts that are missing", async () => {
    expect(missingVariantLangs(["Sugar", "चीनी"])).toEqual(["kn", "ta", "te", "ml"]);
    const res = await withScriptVariants("Sugar", ["चीनी"], { generate: gen });
    expect(res.added).toHaveLength(4);
  });
});

describe("backfill", () => {
  it("is idempotent and supports dry-run", async () => {
    const products = [{ id: "1", sku: "S1", name: "Sugar", aliases: ["cheeni"] }];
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
    expect(dry.updated).toBe(1);
    expect(db.query.mock.calls.some(([s]) => String(s).startsWith("UPDATE"))).toBe(false);
    expect((await backfillScriptVariants(db, opts)).updated).toBe(1);
    expect(products[0]!.aliases).toHaveLength(6);
    const again = await backfillScriptVariants(db, opts);
    expect(again).toMatchObject({ updated: 0, skipped: 1 });
    expect(encodeFn).toHaveBeenCalledTimes(1);
  });
});
