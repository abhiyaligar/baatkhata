/**
 * Property test: for every active catalogue name (21 seed SKUs + 202 from migration 022) and a set of
 * generated Devanagari spellings, a variant accepted by gateVariant is never rejected by gateExistingAlias.
 * The Devanagari generator below is a mock of the model: a plain letter-by-letter phonetic spelling, plus
 * variants with an extra native category word or a dropped category word, which are the shapes the real
 * model produced in production dry runs.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";
import { SHOP_ID, sql } from "./helpers/transcript";
import { gateExistingAlias, gateVariant, stripSizes } from "../lib/agent/script-variants-gate";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
vi.mock("../lib/sie", async (orig) => (await import("./helpers/transcript")).sieMock(await orig()));

const CONS: Record<string, string> = {
  b: "ब", c: "क", d: "द", f: "फ", g: "ग", h: "ह", j: "ज", k: "क", l: "ल", m: "म", n: "न", p: "प", q: "क",
  r: "र", s: "स", t: "ट", v: "व", w: "व", x: "क्स", y: "य", z: "ज़",
};
const VOW: Record<string, [string, string]> = { a: ["अ", ""], e: ["ए", "े"], i: ["इ", "ि"], o: ["ओ", "ो"], u: ["उ", "ु"] };

function devanagari(word: string): string {
  const w = word.toLowerCase().replace(/[^a-z]/g, "");
  let out = "";
  for (let i = 0; i < w.length; i += 1) {
    const ch = w[i]!;
    const vowel = VOW[ch];
    if (vowel) {
      out += i === 0 || VOW[w[i - 1]!] ? vowel[0] : vowel[1];
      continue;
    }
    const cons = CONS[ch];
    if (!cons) continue;
    const next = w[i + 1];
    out += cons + (next && !VOW[next] ? "्" : "");
    // Inherent vowel of a final consonant is dropped in Hindi; a consonant before a vowel takes its matra.
  }
  return out;
}

const EXTRA_WORDS = ["नमक", "घी", "तेल", "ताज़ा"];
let names: string[] = [];

beforeAll(async () => {
  names = (await sql(`SELECT name FROM products WHERE shop_id = $1 AND active ORDER BY sku`, [SHOP_ID])).map((r) => String(r.name));
});

describe("gateVariant never accepts what gateExistingAlias removes", () => {
  it("covers all 223 catalogue names", () => {
    expect(names).toHaveLength(223);
  });

  it("agrees on spelled, extended and shortened variants of every name", () => {
    const flips: string[] = [];
    let accepted = 0;
    for (const name of names) {
      const tokens = stripSizes(name).split(/\s+/).filter(Boolean);
      const spelled = tokens.map(devanagari).filter(Boolean);
      const variants = new Set<string>([
        spelled.join(" "),
        spelled.slice(0, -1).join(" "),
        spelled.slice(1).join(" "),
        ...EXTRA_WORDS.map((extra) => `${spelled.join(" ")} ${extra}`),
        ...EXTRA_WORDS.map((extra) => `${extra} ${spelled.join(" ")}`),
      ]);
      for (const variant of variants) {
        if (!variant.trim()) continue;
        const generated = gateVariant(variant, name);
        if (!generated.ok) continue;
        accepted += 1;
        const saved = gateExistingAlias(generated.text, name);
        if (!saved.ok) flips.push(`${name} / ${variant}: ${saved.reason}`);
      }
    }
    expect(accepted).toBeGreaterThan(100);
    expect(flips).toEqual([]);
  });

  it("rejects a generated variant whose only extra word is an unknown native word", () => {
    const res = gateVariant("अमूल नमक", "Amul Butter");
    expect(res.ok).toBe(false);
  });
});
