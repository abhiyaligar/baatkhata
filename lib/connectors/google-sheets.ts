/**
 * Google Sheets push. Uses a service account (no OAuth screen): the owner creates the account, shares the sheet with
 * its email as Editor, and sets two server env vars. Values are written RAW (never parsed as formulas).
 *   GOOGLE_SERVICE_ACCOUNT_JSON  the service account key file contents (client_email + private_key)
 *   GOOGLE_SHEETS_SPREADSHEET_ID the id from the sheet URL
 */
import { createSign } from "crypto";
import { HttpError } from "../http-error";
import type { Table } from "./sheet";

const SCOPE = "https://www.googleapis.com/auth/spreadsheets";
const TOKEN_URL = "https://oauth2.googleapis.com/token";

export type SheetsConfig = { clientEmail: string; privateKey: string; spreadsheetId: string };

/** The config, or the first thing that is missing. Never returns secret values in `gap`. */
export function googleSheetsConfig(env: Record<string, string | undefined> = process.env): { config: SheetsConfig | null; gap: string | null } {
  const raw = env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim() ?? "";
  const spreadsheetId = env.GOOGLE_SHEETS_SPREADSHEET_ID?.trim() ?? "";
  if (!raw) return { config: null, gap: "Set GOOGLE_SERVICE_ACCOUNT_JSON on the server (service account key)." };
  if (!spreadsheetId) return { config: null, gap: "Set GOOGLE_SHEETS_SPREADSHEET_ID on the server and share the sheet with the service account email." };
  try {
    const parsed = JSON.parse(raw) as { client_email?: unknown; private_key?: unknown };
    if (typeof parsed.client_email !== "string" || typeof parsed.private_key !== "string") throw new Error("shape");
    return { config: { clientEmail: parsed.client_email, privateKey: parsed.private_key, spreadsheetId }, gap: null };
  } catch {
    return { config: null, gap: "GOOGLE_SERVICE_ACCOUNT_JSON is not a valid service account key." };
  }
}

const b64 = (value: string | Buffer) => Buffer.from(value).toString("base64url");

async function accessToken(cfg: SheetsConfig, now = Date.now()): Promise<string> {
  const iat = Math.floor(now / 1000);
  const head = b64(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64(JSON.stringify({ iss: cfg.clientEmail, scope: SCOPE, aud: TOKEN_URL, iat, exp: iat + 3600 }));
  const signature = createSign("RSA-SHA256").update(`${head}.${claims}`).sign(cfg.privateKey).toString("base64url");
  const res = await call(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${head}.${claims}.${signature}` }),
  });
  const body = (await res.json().catch(() => ({}))) as { access_token?: string };
  if (!res.ok || !body.access_token) throw new HttpError(502, "Google rejected the service account key");
  return body.access_token;
}

const TIMEOUT_MS = 15_000;
const call = (url: string, init: RequestInit) => fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });

/** 1 -> A, 27 -> AA. */
function columnLetters(n: number): string {
  let out = "";
  for (let k = Math.max(n, 1); k > 0; k = Math.floor((k - 1) / 26)) out = String.fromCharCode(65 + ((k - 1) % 26)) + out;
  return out;
}

/**
 * Replace the tab named after the table with its rows. Creates the tab when missing. The new rows are written first and
 * only the leftover cells below and to the right are cleared afterwards, so a failed write never empties the tab.
 * Values go in RAW, which never parses formulas, so no formula guard is applied (it would show a literal apostrophe).
 */
export async function pushTable(table: Table): Promise<{ tab: string; rows: number; spreadsheetId: string }> {
  const { config, gap } = googleSheetsConfig();
  if (!config) throw new HttpError(400, gap ?? "Google Sheets is not set up");
  try {
    return await push(config, table);
  } catch (err) {
    if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) throw new HttpError(504, "Google Sheets did not answer in time. Try again");
    throw err;
  }
}

async function push(config: SheetsConfig, table: Table) {
  const token = await accessToken(config);
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(config.spreadsheetId)}`;
  const auth = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  const tab = table.name.replace(/[\\/?*[\]:']/g, " ").slice(0, 100) || "Baatkhata";

  // Adding a tab that exists returns 400; that is fine.
  const added = await call(`${base}:batchUpdate`, { method: "POST", headers: auth, body: JSON.stringify({ requests: [{ addSheet: { properties: { title: tab } } }] }) });
  if (added.status === 403 || added.status === 404) throw new HttpError(502, "Google Sheets denied access. Share the sheet with the service account email as Editor");
  const range = encodeURIComponent(`'${tab}'`);
  const values = [table.headers, ...table.rows].map((row) => row.map((cell) => (cell == null ? "" : cell)));
  const put = await call(`${base}/values/${range}!A1?valueInputOption=RAW`, { method: "PUT", headers: auth, body: JSON.stringify({ values }) });
  if (put.status === 403 || put.status === 404) throw new HttpError(502, "Google Sheets denied access. Share the sheet with the service account email as Editor");
  if (!put.ok) throw new HttpError(502, `Google Sheets write failed (${put.status})`);
  // Trim what the previous push left behind. Best effort: a failure here leaves stale cells, never missing data.
  const width = Math.max(table.headers.length, ...table.rows.map((r) => r.length));
  for (const leftover of [`${columnLetters(width + 1)}1:ZZZ`, `A${values.length + 1}:ZZZ`]) {
    await call(`${base}/values/${encodeURIComponent(`'${tab}'!${leftover}`)}:clear`, { method: "POST", headers: auth, body: "{}" }).catch(() => undefined);
  }
  return { tab, rows: table.rows.length, spreadsheetId: config.spreadsheetId };
}
