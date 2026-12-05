/**
 * Settings / Counter sign-up offer every reply language the bot supports, and every place that saves
 * a language accepts the same set: the API routes, the shop CHECK constraint (migrations) and the Owner AI.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CHAT_LANGUAGE_PREFERENCE_ERROR,
  CHAT_LANGUAGE_PREFERENCE_IDS,
  CHAT_LANGUAGE_PREFERENCE_OPTIONS,
  isChatLanguagePreference,
} from "../lib/chat-language-preference";
import { isLanguageId } from "../lib/languages";
import { ownerLanguageSystemAddon, resolveOwnerReplyLanguage } from "../lib/owner-assistant-language";

const ELEVEN = ["en", "hinglish", "hi", "kn", "kanglish", "ta", "tanglish", "te", "telgish", "ml", "malayalish"];

const updateCustomerLanguage = vi.fn(async (language: string) => ({ language }));
const updateShopOwnerLanguage = vi.fn(async (_shop: string | null, language: string) => ({ owner_language: language }));
vi.mock("../lib/customer-session", () => ({ updateCustomerLanguage: (l: string) => updateCustomerLanguage(l) }));
vi.mock("../lib/owner-auth", () => ({ hasValidOwnerSession: () => true }));
vi.mock("next/headers", () => ({ cookies: async () => ({}) }));
vi.mock("../lib/orders", () => ({
  httpFailure: (err: unknown) => ({ status: 500, body: { error: String(err) } }),
  updateShopOwnerLanguage: (s: string | null, l: string) => updateShopOwnerLanguage(s, l),
}));

const put = (body: unknown) =>
  new Request("http://x/api", { method: "PUT", body: JSON.stringify(body), headers: { "content-type": "application/json" } });

beforeEach(() => {
  updateCustomerLanguage.mockClear();
  updateShopOwnerLanguage.mockClear();
});

describe("chat language list", () => {
  it("offers exactly the 11 bot reply languages, each with a label", () => {
    expect([...CHAT_LANGUAGE_PREFERENCE_IDS].sort()).toEqual([...ELEVEN].sort());
    expect(CHAT_LANGUAGE_PREFERENCE_OPTIONS.map((row) => row.id).sort()).toEqual([...ELEVEN].sort());
    for (const id of ELEVEN) expect(isChatLanguagePreference(id)).toBe(true);
    const label = (id: string) => CHAT_LANGUAGE_PREFERENCE_OPTIONS.find((row) => row.id === id)!.label;
    expect(label("en")).toBe("English");
    expect(label("tanglish")).toMatch(/Tanglish.*Tamil in English letters/);
    expect(label("malayalish")).toMatch(/Manglish/);
  });

  it("matches lib/languages ids and the reply template set", () => {
    for (const id of ELEVEN) expect(isLanguageId(id)).toBe(true);
    const templates = readFileSync(path.join(process.cwd(), "lib/reply-templates.ts"), "utf8");
    const union = templates.match(/export type TemplateLanguage = ([^;]+);/)![1]!;
    expect([...union.matchAll(/"(\w+)"/g)].map((m) => m[1]).sort()).toEqual([...ELEVEN].sort());
  });

  it("rejects ids outside the list", () => {
    for (const bad of ["english", "mr", "", null, undefined, 3, "Tamil"]) expect(isChatLanguagePreference(bad)).toBe(false);
    expect(CHAT_LANGUAGE_PREFERENCE_ERROR).toContain("malayalish");
  });
});

describe("language API routes", () => {
  it.each(ELEVEN)("PUT /api/auth/language and /api/owner/language accept %s", async (id) => {
    const customer = await import("../app/api/auth/language/route");
    const owner = await import("../app/api/owner/language/route");
    expect((await customer.PUT(put({ language: id }))).status).toBe(200);
    expect(updateCustomerLanguage).toHaveBeenCalledWith(id);
    expect((await owner.PUT(put({ language: id }))).status).toBe(200);
    expect(updateShopOwnerLanguage).toHaveBeenCalledWith(null, id);
  });

  it("both routes answer 400 with the full list for an unknown language", async () => {
    const customer = await import("../app/api/auth/language/route");
    const owner = await import("../app/api/owner/language/route");
    for (const route of [customer, owner]) {
      const res = await route.PUT(put({ language: "klingon" }));
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe(CHAT_LANGUAGE_PREFERENCE_ERROR);
    }
    expect(updateCustomerLanguage).not.toHaveBeenCalled();
    expect(updateShopOwnerLanguage).not.toHaveBeenCalled();
  });
});

describe("shops.owner_language CHECK constraint", () => {
  it("allows all 11 and rejects others after the real migrations", async () => {
    const { PGlite } = await import("@electric-sql/pglite");
    const { vector } = await import("@electric-sql/pglite-pgvector");
    const { pgcrypto } = await import("@electric-sql/pglite/contrib/pgcrypto");
    const db = new PGlite({ extensions: { vector, pgcrypto } });
    await db.waitReady;
    const dir = path.join(process.cwd(), "db", "migrations");
    for (const file of readdirSync(dir).filter((name) => name.endsWith(".sql")).sort()) await db.exec(readFileSync(path.join(dir, file), "utf8"));
    const constraint = (
      (await db.query(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'shops_owner_language_check'`)).rows[0] as { def: string }
    ).def;
    for (const id of ELEVEN) expect(constraint).toContain(`'${id}'`);
    expect(constraint).not.toContain("'mr'");
    await db.close();
  });
});

describe("Owner AI replies in each Settings language", () => {
  it.each(ELEVEN)("%s has a reply instruction and wins when the turn is ambiguous", (id) => {
    expect(ownerLanguageSystemAddon(id as never)).toMatch(/^Reply to the owner in/);
    expect(resolveOwnerReplyLanguage("", [], id as never)).toBe(id);
  });
});
