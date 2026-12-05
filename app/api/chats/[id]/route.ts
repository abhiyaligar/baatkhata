import { NextResponse } from "next/server";
import { deleteChatThread } from "../../../../lib/chats";
import {
  counterOwnerToolRefusalMessage,
  findOwnerScopedCounterFields,
} from "../../../../lib/counter-guardrails";
import { httpFailure } from "../../../../lib/orders";
import { requireCustomerSession } from "../../../../lib/customer-session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireCustomerSession();
    const url = new URL(request.url);
    const smuggled = findOwnerScopedCounterFields(url.searchParams);
    if (smuggled.length > 0) {
      return NextResponse.json(
        { error: counterOwnerToolRefusalMessage(smuggled) },
        { status: 403 },
      );
    }
    const { id } = await context.params;
    const result = await deleteChatThread(id, session.customerId, session.shopId);
    return NextResponse.json(result);
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
