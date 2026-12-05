import { describe, expect, it, vi } from "vitest";
import { backfillScriptVariants } from "../lib/agent/script-variants-backfill";
import { gateVariant } from "../lib/agent/script-variants-gate";

// Fixtures from the Render dry run (real SIE + DB) of `backfill:variants -- --revalidate --dry-run`.
const NAMES: Record<string, string> = {
  "ATTA-5": "Aashirvaad Atta 5kg",
  "ATTA-FORTUNE": "Fortune Chakki Fresh Atta 5kg",
  BISCUIT: "Parle-G",
  "BISCUIT-GD": "Britannia Good Day",
  BRUSH: "Colgate Soft Toothbrush",
  "BRUSH-ORALB": "Oral-B CrissCross Toothbrush",
  "COLGATE-RED": "Colgate Red 200g",
};

/** [sku, alias]: must survive revalidation (seed aliases and good generated ones). */
const KEEP: Array<[string, string]> = [
  ["ATTA-5", "ಆಟಾ"], ["ATTA-5", "ಆಟ್ಟಾ"],
  ["ATTA-FORTUNE", "फॉर्च्यून आटा"],
  ["ATTA-FORTUNE", "ಫೋರ್ಚೂನ್ ಚಕ್ಕಿ ತಾಜಾ ಅಟ್ಟಾ 5ಕೆಜಿ"],
  ["BISCUIT", "ಬಿಸ್ಕೆಟ್"],
  ["BISCUIT-GD", "गुड डे"], ["BISCUIT-GD", "ब्रिटानिया"], ["BISCUIT-GD", "ಗುಡ್ ಡೇ"],
  ["BRUSH", "टूथब्रश"], ["BRUSH", "ब्रश"], ["BRUSH", "कोलगेट ब्रश"], ["BRUSH", "ಟೂತ್‌ಬ್ರಶ್"],
  ["BRUSH", "கோல்கேட் மென் பல் துலக்கு"],
  ["BRUSH-ORALB", "ओरल बी"], ["BRUSH-ORALB", "ओरल बी ब्रश"],
  ["BRUSH-ORALB", "ഓറല്‍- ബി ക്രിസ്സ്ക്രോസ് പല്ലുതേപ്പ്"],
  ["COLGATE-RED", "लाल कोलगेट"], ["COLGATE-RED", "ಕಾಲ್ಗೇಟ್"], ["COLGATE-RED", "கோல்கேட் சிவப்பு"],
];

/** Must be removed. */
const REMOVE: Array<[string, string]> = [
  ["BISCUIT", "ஜி-பேச்சு"], ["BISCUIT", "జి- స్పీచ్"], ["BISCUIT", "ജി- സംസാരം"],
  ["BRUSH", "టోనర్"],
  ["BRUSH", "പല്ലുതേയ്ക്കല്‍"],
  ["BRUSH-ORALB", "ஓரல்-பி கிரிஸ்க்ரோஸ் பற்தூள்"],
  ["BRUSH-ORALB", "ಪೇಸ್ಟ್Name"], ["BRUSH-ORALB", "టోనర్Name"],
  ["BISCUIT-GD", "பிரிட்டினியாவின் நல்ல நாள்"], ["BISCUIT-GD", "ബ്രിട്ടീഷ് ഇന്ത്യ"],
  ["COLGATE-RED", "ఎరుపు"],
  ["ATTA-FORTUNE", "ஃபோர்ச்சூன் சாக்கி நறுமண அட்டா 5கிலோ"],
];

/** New full-name generations that the gate must accept. */
const ACCEPT_NEW: Array<[string, string]> = [
  ["Parle-G", "ಪಾರ್ಲೆ-ಜೆ"], ["Parle-G", "பார்லே-ஜே"], ["Parle-G", "పార్లెజ్"], ["Parle-G", "പാർലെ ജി"],
];

function setup(extra: Array<[string, string]>) {
  const bySku = new Map<string, string[]>();
  for (const [sku, alias] of extra) bySku.set(sku, [...(bySku.get(sku) ?? []), alias]);
  const rows = Object.entries(NAMES).map(([sku, name], i) => ({ id: String(i), shop_id: "shop", sku, name, aliases: [name, "latin slang", ...(bySku.get(sku) ?? [])] }));
  const query = vi.fn(async (sql: string, params?: unknown[]) => {
    if (sql.includes("FROM action_log")) return { rows: [] };
    if (sql.startsWith("SELECT")) return { rows: rows.map((r) => ({ ...r })) };
    rows.find((r) => r.id === params![0])!.aliases = params![1] as string[];
    return { rows: [] };
  });
  return { rows, db: { query } };
}
const encodeFn = vi.fn(async (_m: string, phrases: string[]) => phrases.map(() => [1, 0]));
const run = (db: ReturnType<typeof setup>["db"], log: (m: string) => void = () => {}) =>
  backfillScriptVariants(db, { revalidate: true, generate: async () => "", encodeFn, log });

describe("Render fixtures", () => {
  it("keeps every good alias, whether seed-protected or accepted by the gate", async () => {
    const { db, rows } = setup(KEEP);
    const res = await run(db);
    expect(res.removed).toBe(0);
    expect(res.kept).toBe(KEEP.length);
    for (const [sku, alias] of KEEP) expect(rows.find((r) => r.sku === sku)!.aliases).toContain(alias);
  });

  it("removes every bad alias", async () => {
    const { db, rows } = setup(REMOVE);
    const res = await run(db);
    expect(res.removed).toBe(REMOVE.length);
    for (const [sku, alias] of REMOVE) expect(rows.find((r) => r.sku === sku)!.aliases).not.toContain(alias);
  });

  it("accepts the Parle-G spellings (hyphen, single letter G, joined parlej)", () => {
    for (const [name, text] of ACCEPT_NEW) expect(gateVariant(text, name), text).toMatchObject({ ok: true });
  });

  it("still rejects wrong Parle-G variants", () => {
    for (const bad of ["ಪಾರ್ಲೆ", "ಪಾರ್ಲೆ-ಕೆ", "ஜி-பேச்சு"]) expect(gateVariant(bad, "Parle-G").ok, bad).toBe(false);
  });

  it("logs seed protection in dry run", async () => {
    const { db } = setup([["ATTA-5", "ಆಟಾ"]]);
    const lines: string[] = [];
    await backfillScriptVariants(db, { revalidate: true, dryRun: true, generate: async () => "", encodeFn, log: (m) => lines.push(m) });
    expect(lines).toContain('protected: ATTA-5 kn "ಆಟಾ" (seed)');
  });

  it("pure-category aliases outside the seed are removed when another SKU shares the category", async () => {
    const { db, rows } = setup([["BRUSH-ORALB", "பிரஷ்"], ["BRUSH", "பிரஷ்"]]);
    await run(db);
    expect(rows.find((r) => r.sku === "BRUSH")!.aliases).not.toContain("பிரஷ்"); // two toothbrush SKUs
  });

  it("pure-category aliases outside the seed are kept when the product is the only one in the category", async () => {
    const { db, rows } = setup([["ATTA-5", "மாவு"]]);
    // ATTA-FORTUNE is also atta, so this is shared and removed.
    await run(db);
    expect(rows.find((r) => r.sku === "ATTA-5")!.aliases).not.toContain("மாவு");
    const only = setup([["BISCUIT", "பிஸ்கட்"]]);
    only.rows.find((r) => r.sku === "BISCUIT")!.name = "Parle-G Biscuit";
    await run(only.db);
    expect(only.rows.find((r) => r.sku === "BISCUIT")!.aliases).toContain("பிஸ்கட்");
  });
});

describe("model_not_found logging and seed list", () => {
  it("prints the valid-id list once per model, then a short line", async () => {
    const { SieRequestError } = await import("../lib/sie");
    const { failureReason, resetMissingModelReports } = await import("../lib/agent/chat-fallback");
    resetMissingModelReports();
    const err = new SieRequestError("model_not_found: Model 'x/y' not found. Did you mean one of: 'x/y:a', 'x/y:b'?", 404);
    expect(failureReason(err)).toContain("Did you mean");
    expect(failureReason(err)).not.toContain("Did you mean");
  });

  it("seed alias list is in sync with db/seed.sql and migrations", async () => {
    const { spawnSync } = await import("node:child_process");
    const res = spawnSync(process.execPath, ["scripts/gen-seed-aliases.mjs", "--check"]);
    expect(res.status).toBe(0);
  });
});
