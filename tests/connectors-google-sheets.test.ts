import { generateKeyPairSync } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { googleSheetsConfig, pushTable } from "../lib/connectors/google-sheets";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  delete process.env.GOOGLE_SHEETS_SPREADSHEET_ID;
});

describe("google sheets", () => {
  it("names what is missing without leaking values", () => {
    expect(googleSheetsConfig({}).gap).toMatch(/GOOGLE_SERVICE_ACCOUNT_JSON/);
    expect(googleSheetsConfig({ GOOGLE_SERVICE_ACCOUNT_JSON: "{}" }).gap).toMatch(/GOOGLE_SHEETS_SPREADSHEET_ID/);
    expect(googleSheetsConfig({ GOOGLE_SERVICE_ACCOUNT_JSON: "nope", GOOGLE_SHEETS_SPREADSHEET_ID: "x" }).gap).toMatch(/not a valid/);
  });

  it("refuses to push when not configured", async () => {
    await expect(pushTable({ name: "T", headers: ["a"], rows: [] })).rejects.toMatchObject({ status: 400 });
  });

  it("pushes values as RAW (no apostrophe), writes before trimming, and never clears before a failed write", async () => {
    process.env.GOOGLE_SERVICE_ACCOUNT_JSON = JSON.stringify({ client_email: "bot@x.iam.gserviceaccount.com", private_key: privateKey });
    process.env.GOOGLE_SHEETS_SPREADSHEET_ID = "sheet123";
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      if (String(url).includes("oauth2")) return new Response(JSON.stringify({ access_token: "tok" }), { status: 200 });
      return new Response("{}", { status: 200 });
    });
    const out = await pushTable({ name: "Stock", headers: ["SKU", "Name"], rows: [["A", "=BAD()"]] });
    expect(out).toMatchObject({ tab: "Stock", rows: 1, spreadsheetId: "sheet123" });
    const put = calls.find((c) => c.init?.method === "PUT")!;
    expect(put.url).toContain("valueInputOption=RAW");
    expect(JSON.parse(String(put.init!.body)).values[1]).toEqual(["A", "=BAD()"]);
    const order = calls.filter((c) => !c.url.includes("oauth2")).map((c) => (c.init?.method === "PUT" ? "put" : c.url.endsWith(":clear") ? "clear" : "other"));
    expect(order.indexOf("put")).toBeLessThan(order.indexOf("clear"));
    expect((put.init!.headers as Record<string, string>).authorization).toBe("Bearer tok");
  });

  it("keeps the old tab when the write fails", async () => {
    process.env.GOOGLE_SERVICE_ACCOUNT_JSON = JSON.stringify({ client_email: "bot@x.iam.gserviceaccount.com", private_key: privateKey });
    process.env.GOOGLE_SHEETS_SPREADSHEET_ID = "sheet123";
    const urls: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      urls.push(String(url));
      if (String(url).includes("oauth2")) return new Response(JSON.stringify({ access_token: "tok" }), { status: 200 });
      return new Response("{}", { status: init?.method === "PUT" ? 500 : 200 });
    });
    await expect(pushTable({ name: "Stock", headers: ["a"], rows: [] })).rejects.toMatchObject({ status: 502 });
    expect(urls.some((u) => u.endsWith(":clear"))).toBe(false);
  });
});
