import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
vi.mock("../lib/sie", async (orig) => (await import("./helpers/transcript")).sieMock((await orig()) as Record<string, unknown>));
let signedIn = true;
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("../lib/owner-auth", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  hasValidOwnerSession: () => signedIn,
}));

import { OWNER_ONLY_TOOL_NAMES } from "../lib/counter-guardrails";
import { verifyDownloadToken } from "../lib/connectors/generate";
import { splitDownloadLinks } from "../lib/owner-ai-download-links";
import { OWNER_AI_DEFAULT_FAVORITES } from "../lib/owner-ai-favorites";
import { hasExportWord, routeOwnerQuestion } from "../lib/owner-ai-router";
import { ownerLanguageSystemAddon } from "../lib/owner-assistant-language";
import { EXPORT_SYSTEM_ADDON, OWNER_EXPORT_TOOLS, tryRunExportTool } from "../lib/owner-assistant-exports";
import { SHOP_ID, resetOrders } from "./helpers/transcript";

const download = () => import("../app/api/owner/connectors/download/route");

async function run(name: string, args: Record<string, unknown> = {}) {
  const call = { id: "t", type: "function" as const, function: { name, arguments: JSON.stringify(args) } };
  const out = await tryRunExportTool(SHOP_ID, call);
  if (!out) throw new Error(`not a tool: ${name}`);
  return { out, json: JSON.parse(out.content) as Record<string, any> };
}

const tokenOf = (downloadUrl: string) => new URL(downloadUrl, "http://localhost").searchParams.get("token")!;

beforeEach(async () => {
  signedIn = true;
  process.env.OWNER_PIN = "4321";
  await resetOrders();
});
afterEach(() => {
  delete process.env.OWNER_PIN;
  vi.useRealTimers();
});

describe("export tools registry", () => {
  it("are owner-only, read-only and not UI imports", () => {
    expect(OWNER_ONLY_TOOL_NAMES).toContain("export_data");
    expect(OWNER_ONLY_TOOL_NAMES).toContain("export_tally");
    expect(OWNER_EXPORT_TOOLS.map((t) => t.function.name)).toEqual(["export_data", "export_tally"]);
    expect(EXPORT_SYSTEM_ADDON).not.toMatch(/—/);
    expect(EXPORT_SYSTEM_ADDON).not.toMatch(/import_data|import_/);
  });

  it("has a chip and trigger words in every reply language", () => {
    expect(OWNER_AI_DEFAULT_FAVORITES.some((f) => f.prompt === "stock ka Excel bhejo")).toBe(true);
    for (const lang of ["en", "hinglish", "hi", "kn", "kanglish", "ta", "tanglish", "te", "telgish", "ml", "malayalish"] as const) {
      const addon = ownerLanguageSystemAddon(lang);
      expect(addon, lang).toContain("export_data");
      expect(addon, lang).toContain("export_tally");
    }
  });
});

describe("routing", () => {
  it("sends export requests to the model", () => {
    for (const q of ["stock ka Excel bhejo", "sales csv download", "tally export", "udhaar ki sheet", "report bhejo"]) {
      expect(hasExportWord(q), q).toBe(true);
      const route = routeOwnerQuestion(q);
      expect(route.tier, q).toBe("gemma");
      expect(route.reason, q).toBe("export request");
    }
    expect(hasExportWord("what was my profit today?")).toBe(false);
  });
});

describe("export_data", () => {
  it("returns a working signed link for stock as xlsx and csv", async () => {
    const { json, out } = await run("export_data", { kind: "stock" });
    expect(out.ok).toBe(true);
    expect(json.download_url).toMatch(/^\/api\/owner\/connectors\/download\?token=/);
    expect(json.filename).toMatch(/^baatkhata-stock-.*\.xlsx$/);
    expect(json.rows).toBeGreaterThanOrEqual(0);
    const res = await (await download()).GET(new Request(`http://localhost${json.download_url}`));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toContain(json.filename);

    const csv = await run("export_data", { kind: "udhaar", format: "csv" });
    expect(csv.json.filename).toMatch(/\.csv$/);
    const csvRes = await (await download()).GET(new Request(`http://localhost${csv.json.download_url}`));
    expect(csvRes.status).toBe(200);
  });

  it("supports every kind and a period for sales and orders", async () => {
    for (const kind of ["stock", "sales", "udhaar", "vendor_dues", "orders"]) {
      const { out } = await run("export_data", { kind, period: "7d" });
      expect(out.ok, kind).toBe(true);
    }
    expect((await run("export_data", { kind: "sales", period: "7d" })).json.filename).toContain("last-7-days");
  });

  it("refuses bad input", async () => {
    expect((await run("export_data", { kind: "secrets" })).out.ok).toBe(false);
    expect((await run("export_data", { kind: "stock", format: "pdf" })).out.ok).toBe(false);
    expect((await run("export_data", { kind: "sales", period: "forever" })).out.ok).toBe(false);
  });

  it("reports when the owner PIN is not set", async () => {
    delete process.env.OWNER_PIN;
    const { out } = await run("export_data", { kind: "stock" });
    expect(out.ok).toBe(false);
  });
});

describe("export_tally", () => {
  it("returns a Tally XML link for a date range and rejects bad ranges", async () => {
    const { json, out } = await run("export_tally", { from: "2026-04-01", to: "2026-04-30" });
    expect(out.ok).toBe(true);
    expect(json.filename).toMatch(/tally-vouchers.*\.xml$/);
    const res = await (await download()).GET(new Request(`http://localhost${json.download_url}`));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("xml");
    expect((await run("export_tally", { from: "April", to: "May" })).out.ok).toBe(false);
    expect((await run("export_tally", { from: "2026-05-01", to: "2026-04-01" })).out.ok).toBe(false);
  });
});

describe("link security", () => {
  it("rejects a tampered token, an expired token and a missing session", async () => {
    const { json } = await run("export_data", { kind: "stock" });
    const token = tokenOf(json.download_url);
    const { GET } = await download();
    const at = (t: string) => new Request(`http://localhost/api/owner/connectors/download?token=${t}`);

    const [body, sig] = token.split(".") as [string, string];
    const forged = Buffer.from(JSON.stringify({ exp: 9999999999, t: { kind: "export", shop_id: SHOP_ID, export_kind: "sales", format: "csv" } })).toString("base64url");
    expect((await GET(at(`${forged}.${sig}`))).status).toBe(403);
    expect((await GET(at(`${body}.${sig.slice(0, -2)}xx`))).status).toBe(403);

    signedIn = false;
    expect((await GET(at(token))).status).toBe(401);
    signedIn = true;
    expect((await GET(at(token))).status).toBe(200);

    expect(verifyDownloadToken(token, Date.now() + 11 * 60_000)).toBeNull();
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 11 * 60_000);
    expect((await GET(at(token))).status).toBe(403);
  });
});

describe("chat links", () => {
  it("splits a reply into text and a download link", () => {
    const parts = splitDownloadLinks("Here:\n/api/owner/connectors/download?token=abc.def_-\nValid 10 minutes.");
    expect(parts.map((p) => p.href ?? null)).toEqual([null, "/api/owner/connectors/download?token=abc.def_-", null]);
    expect(splitDownloadLinks("plain")).toEqual([{ text: "plain" }]);
  });
});
