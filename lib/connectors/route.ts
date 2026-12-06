/** Shared owner-route plumbing for /api/owner/connectors/*. */
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { hasValidOwnerSession } from "../owner-auth";
import { httpFailure } from "../orders";
import { HttpError } from "../http-error";
import { MAX_FILE_BYTES, parseMapping, parseUpload, type ColumnMapping, type ParsedSheet } from "./sheet";
import type { FileResult } from "./generate";

const NO_STORE = { "cache-control": "no-store" };

export function unauthorized() {
  return NextResponse.json({ error: "Owner PIN required" }, { status: 401, headers: NO_STORE });
}

/** Runs the handler for a signed-in owner; maps errors to JSON. */
export async function ownerRoute(handler: () => Promise<Response>): Promise<Response> {
  try {
    if (!hasValidOwnerSession(await cookies())) return unauthorized();
    return await handler();
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status, headers: NO_STORE });
  }
}

export function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export function requireShopId(value: string | null | undefined): string {
  const id = value?.trim() ?? "";
  if (!id) throw new HttpError(400, "shop_id is required");
  return id;
}

export function fileResponse(file: FileResult): Response {
  const safe = file.filename.replace(/[^A-Za-z0-9._-]/g, "_");
  return new Response(typeof file.body === "string" ? file.body : new Uint8Array(file.body), {
    status: 200,
    headers: { "content-type": file.contentType, "content-disposition": `attachment; filename="${safe}"`, ...NO_STORE, "x-content-type-options": "nosniff" },
  });
}

/** Multipart upload: file + shop_id + optional mapping JSON + any extra string fields. */
export async function readUpload(request: Request): Promise<{
  shopId: string;
  bytes: Buffer;
  sheet: ParsedSheet;
  mapping: ColumnMapping;
  form: FormData;
}> {
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_FILE_BYTES + 256 * 1024) throw new HttpError(413, "File is larger than 5 MB");
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw new HttpError(400, "Send the file as multipart form data");
  }
  const file = form.get("file");
  if (!(file instanceof File)) throw new HttpError(400, "file is required");
  if (file.size > MAX_FILE_BYTES) throw new HttpError(413, "File is larger than 5 MB");
  const bytes = Buffer.from(await file.arrayBuffer());
  const sheet = await parseUpload(bytes, file.name);
  return { shopId: requireShopId(String(form.get("shop_id") ?? "")), bytes, sheet, mapping: parseMapping(form.get("mapping")), form };
}

export function isConfirmed(form: FormData): boolean {
  return form.get("confirm") === "yes";
}
