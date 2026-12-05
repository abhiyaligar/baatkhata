import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { CHAT_LANGUAGE_PREFERENCE_ERROR, isChatLanguagePreference } from "../../../../lib/chat-language-preference";
import { hasValidOwnerSession } from "../../../../lib/owner-auth";
import { httpFailure, updateShopOwnerLanguage } from "../../../../lib/orders";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function PUT(request: Request) {
  try {
    const jar = await cookies();
    if (!hasValidOwnerSession(jar)) {
      return NextResponse.json({ error: "Owner PIN required" }, { status: 401 });
    }
    const body = await request.json().catch(() => null);
    const record = body !== null && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    if (!isChatLanguagePreference(record.language)) {
      return NextResponse.json(
        { error: CHAT_LANGUAGE_PREFERENCE_ERROR },
        { status: 400 },
      );
    }
    const shopId =
      typeof record.shop_id === "string" && record.shop_id.trim() ? record.shop_id.trim() : null;
    const shop = await updateShopOwnerLanguage(shopId, record.language);
    return NextResponse.json({ shop });
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
