import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getChatThreadForCustomer } from "../../../lib/chats";
import { requireCustomerSession } from "../../../lib/customer-session";
import { httpFailure, listMessages, listOwnerMessagesPage } from "../../../lib/orders";
import { hasValidOwnerSession } from "../../../lib/owner-auth";
import { pageResult, parsePageParams, wantsPage } from "../../../lib/pagination";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const shopId = url.searchParams.get("shop_id")?.trim() ?? "";
    const audience = url.searchParams.get("audience")?.trim() ?? "";
    if (!shopId) return NextResponse.json({ error: "shop_id is required" }, { status: 400 });

    if (audience === "owner") {
      const jar = await cookies();
      if (!hasValidOwnerSession(jar)) {
        return NextResponse.json({ error: "Owner PIN required" }, { status: 401 });
      }
      if (wantsPage(url.searchParams)) {
        const page = parsePageParams(url.searchParams);
        const { items, total } = await listOwnerMessagesPage(shopId, page);
        return NextResponse.json({ messages: items, ...pageResult(items, total, page) });
      }
      const messages = await listMessages(shopId, audience);
      return NextResponse.json(messages);
    }

    if (audience !== "customer") {
      return NextResponse.json({ error: "audience must be customer or owner" }, { status: 400 });
    }

    // Public /orders/[id] judge view loads one order's customer messages by order_id.
    // Counter chat threads (chat_id) always require the customer session.
    const orderId = url.searchParams.get("order_id")?.trim() ?? "";
    if (orderId) {
      const messages = await listMessages(shopId, audience, { orderId });
      return NextResponse.json(messages);
    }

    const session = await requireCustomerSession();
    if (session.shopId !== shopId) {
      return NextResponse.json({ error: "shop_id does not match your session" }, { status: 403 });
    }

    const chatId = url.searchParams.get("chat_id")?.trim() ?? "";
    if (!chatId) return NextResponse.json({ error: "chat_id is required" }, { status: 400 });

    const thread = await getChatThreadForCustomer(chatId, session.customerId, session.shopId);
    if (!thread) return NextResponse.json({ error: "Chat not found" }, { status: 404 });

    const messages = await listMessages(shopId, audience, {
      customerId: session.customerId,
      chatThreadId: chatId,
    });
    return NextResponse.json(messages);
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
