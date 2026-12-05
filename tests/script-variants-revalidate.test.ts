import { describe, expect, it, vi } from "vitest";
import { backfillScriptVariants } from "../lib/agent/script-variants-backfill";

const BAD: Record<string, string[]> = {
  "MTR Toor Dal 1kg": ["மெட்ரோ ரயில் துறை", "ഇംഗ്ലീഷ് വിലാസം 1kg", "1 కిలోగ్రాము 100 గ్రాములు.", "ಟಿಆರ್‌ಟಿಆರ್ ಟಾವರ್ ಡಲ್ 1ಕೆಜಿ"],
  "Mother Dairy Milk 1L": ["ತಾಯಿಯ ಹಾಲು 1 ಲೀಟರ್", "தாய் பால் 1 லிட்டர்", "അമ്മയുടെ പാല്‍ 1 ലിറ്റര്‍", "తల్లి డాయ్రీ పాలు 1 లీటర్"],
  "Madhur Sugar 1kg": ["పెద్ద చక్కెర 1 కిలోగ్రాము", "മധുരം 1 കിലോ"],
  "Tata Tea Gold 250g": ["தாதா தேநீர்"],
  "Dove Beauty Bar": ["ಡೋವ್ ಸುಂದರತೆ ಪಟ್ಟಿಕೆName", "డొవ్ బ్యూటీ బార్Comment"],
  "Sunfeast Yippee 12-pack": ["12- ప్యాక్"],
  "Fortune Sunflower Oil 1L": ["சூரியகாந்தி எண்ணெய்"],
  "Daawat Traditional Basmati 1kg": ["பாரம்பரிய பஸ்மாட்டி", "ദാവത്ത് പതിവ് ബസ്മതി 1 കിലോ"],
  "Tata Sampann Toor Dal 1kg": ["టాటా షాంపాన్ రాయల్ డాల్ 1 కిలోగ్రాము", "தாத்தா சாம்பான் தோர் தல்"],
  "Amul Taaza milk 1L": ["1.అమల్ తజా పాలు"],
};
const GOOD: Record<string, string[]> = {
  "Lux soap": ["லக்ஸ் சோப்பு", "లక్స్ సోప్", "ലക്സ് സോപ്പ്"],
  "India Gate Classic Rice 1kg": ["இந்தியா கேட் கிளாசிக் அரிசி 1 கிலோ"],
  "MAGGI-12": ["ಮ್ಯಾಗಿ", "मैगी"],
};

function makeDb(products: Array<{ sku: string; name: string; aliases: string[] }>, logRows: unknown[] = []) {
  const rows = products.map((p, i) => ({ id: String(i), shop_id: "shop", ...p }));
  const query = vi.fn(async (sql: string, params?: unknown[]) => {
    if (sql.includes("FROM action_log")) return { rows: logRows as Array<Record<string, unknown>> };
    if (sql.startsWith("SELECT")) return { rows: rows.map((r) => ({ ...r })) };
    const row = rows.find((r) => r.id === params![0])!;
    row.aliases = params![1] as string[];
    return { rows: [] };
  });
  return { db: { query }, rows, query };
}
const encodeFn = vi.fn(async (_m: string, phrases: string[]) => phrases.map(() => [1, 0]));
const noGen = async () => "";

describe("revalidate backfill", () => {
  it("removes every bad saved alias and keeps Latin aliases", async () => {
    const products = Object.entries(BAD).map(([name, bad]) => ({ sku: name, name, aliases: [name, "latin slang", ...bad] }));
    const { db, rows } = makeDb(products);
    const lines: string[] = [];
    const res = await backfillScriptVariants(db, { revalidate: true, generate: noGen, encodeFn, log: (m) => lines.push(m) });
    const total = Object.values(BAD).flat().length;
    expect(res.removed).toBe(total);
    for (const row of rows) {
      expect(row.aliases).toEqual([row.name, "latin slang"]);
    }
    expect(lines.filter((l) => l.startsWith("removed: ")).length).toBe(total);
  });

  it("keeps good aliases as they are, without stripping sizes", async () => {
    const products = Object.entries(GOOD).map(([name, good]) => ({ sku: name, name, aliases: [name, ...good] }));
    const { db, rows } = makeDb(products);
    const res = await backfillScriptVariants(db, { revalidate: true, generate: noGen, encodeFn, log: () => {} });
    expect(res.removed).toBe(0);
    expect(res.kept).toBe(Object.values(GOOD).flat().length);
    for (const row of rows) expect(row.aliases).toEqual([row.name, ...GOOD[row.name]!]);
  });

  it("dry run lists removals and writes nothing", async () => {
    const { db, query } = makeDb([{ sku: "MTR", name: "MTR Toor Dal 1kg", aliases: ["MTR Toor Dal 1kg", "மெட்ரோ ரயில் துறை"] }]);
    const lines: string[] = [];
    const MTR: Record<string, string> = { Hindi: "एमटीआर तूर दाल", Kannada: "ಎಂಟಿಆರ್ ತೂರ್ ದಾಲ್", Tamil: "எம்டிஆர் தூர் தால்", Telugu: "ఎంటిఆర్ తూర్ దాల్", Malayalam: "എംടിആർ തൂർ ദാൽ" };
    const lux = async (_m: string, prompt: string) => MTR[/in (\w+) script/.exec(prompt)![1]!]!;
    const res = await backfillScriptVariants(db, { revalidate: true, dryRun: true, generate: lux, encodeFn, log: (m) => lines.push(m) });
    expect(lines.some((l) => /^remove: MTR ta "மெட்ரோ ரயில் துறை" \(similarity \d\.\d\d, /.test(l))).toBe(true);
    expect(lines.some((l) => l.startsWith("would add: MTR "))).toBe(true);
    expect(res.removed).toBe(1);
    expect(query.mock.calls.some(([s]) => String(s).startsWith("UPDATE"))).toBe(false);
  });

  it("protects aliases an owner added, found through action_log", async () => {
    const owner = { shop_id: "shop", detail: { sku: "MTR", patch: { aliases: ["x", "தாய் பால் 1 லிட்டர்"] }, undo: { before: { aliases: ["x"] } } } };
    const { db, rows } = makeDb([{ sku: "MTR", name: "MTR Toor Dal 1kg", aliases: ["MTR Toor Dal 1kg", "தாய் பால் 1 லிட்டர்", "மெட்ரோ ரயில் துறை"] }], [owner]);
    const lines: string[] = [];
    const res = await backfillScriptVariants(db, { revalidate: true, dryRun: true, generate: noGen, encodeFn, log: (m) => lines.push(m) });
    expect(res.removed).toBe(1);
    expect(lines).toContain('protected: MTR ta "தாய் பால் 1 லிட்டர்" (owner-added)');
    await backfillScriptVariants(db, { revalidate: true, generate: noGen, encodeFn, log: () => {} });
    expect(rows[0]!.aliases).toEqual(["MTR Toor Dal 1kg", "தாய் பால் 1 லிட்டர்"]);
  });

  it("is idempotent and re-embeds only when aliases changed", async () => {
    const { db } = makeDb([
      { sku: "A", name: "MTR Toor Dal 1kg", aliases: ["MTR Toor Dal 1kg", "மெட்ரோ ரயில் துறை"] },
      { sku: "B", name: "MAGGI-12", aliases: ["MAGGI-12", "ಮ್ಯಾಗಿ", "मैगी"] },
    ]);
    encodeFn.mockClear();
    const first = await backfillScriptVariants(db, { revalidate: true, generate: noGen, encodeFn, log: () => {} });
    expect(first).toMatchObject({ updated: 1, skipped: 1, removed: 1 });
    expect(encodeFn).toHaveBeenCalledTimes(1);
    const again = await backfillScriptVariants(db, { revalidate: true, generate: noGen, encodeFn, log: () => {} });
    expect(again).toMatchObject({ updated: 0, skipped: 2, removed: 0 });
    expect(encodeFn).toHaveBeenCalledTimes(1);
  });
});
