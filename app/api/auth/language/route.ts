import { NextResponse } from "next/server";
import { CHAT_LANGUAGE_PREFERENCE_ERROR, isChatLanguagePreference } from "../../../../lib/chat-language-preference";
import { updateCustomerLanguage } from "../../../../lib/customer-session";
import { httpFailure } from "../../../../lib/orders";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function PUT(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    const record = body !== null && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    if (!isChatLanguagePreference(record.language)) {
      return NextResponse.json(
        { error: CHAT_LANGUAGE_PREFERENCE_ERROR },
        { status: 400 },
      );
    }
    const customer = await updateCustomerLanguage(record.language);
    return NextResponse.json({ customer });
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
