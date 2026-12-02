import { NextResponse } from "next/server";
import { handleInbound, httpFailure, type MediaFile } from "../../../lib/orders";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const form = await request.formData();
    const shopId = stringField(form.get("shop_id"));
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });
    const text = stringField(form.get("text"));
    const audio = await fileField(form.get("audio"));
    const image = await fileField(form.get("image"));
    const orderId = stringField(form.get("order_id"));
    const present = [text, audio, image].filter(Boolean).length;
    if (present !== 1) {
      return NextResponse.json({ error: "Send exactly one of text, audio, or image." }, { status: 400 });
    }
    const result = await handleInbound({ shopId, text, audio, image, orderId });
    return NextResponse.json(result);
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}

function stringField(value: FormDataEntryValue | null): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

async function fileField(value: FormDataEntryValue | null): Promise<MediaFile | null> {
  if (!value || typeof value === "string") return null;
  if (typeof value.arrayBuffer !== "function" || value.size <= 0) return null;
  return {
    bytes: Buffer.from(await value.arrayBuffer()),
    filename: value.name || "upload",
    mime: value.type || "",
  };
}
