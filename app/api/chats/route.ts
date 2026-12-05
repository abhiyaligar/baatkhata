import { NextResponse } from "next/server";
import { createChatThread, listChatThreads } from "../../../lib/chats";
import { nextChatTitle } from "../../../lib/format";
import {
  counterOwnerToolRefusalMessage,
  findOwnerScopedCounterFields,
} from "../../../lib/counter-guardrails";
import { httpFailure } from "../../../lib/orders";
import { requireCustomerSession } from "../../../lib/customer-session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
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
    const chats = await listChatThreads(session.customerId, session.shopId);
    return NextResponse.json({ chats });
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCustomerSession();
    const body = await request.json().catch(() => null);
    if (body && typeof body === "object" && !Array.isArray(body)) {
      const smuggled = findOwnerScopedCounterFields(body as Record<string, unknown>);
      if (smuggled.length > 0) {
        return NextResponse.json(
          { error: counterOwnerToolRefusalMessage(smuggled) },
          { status: 403 },
        );
      }
    }
    const title =
      body !== null && typeof body === "object" && !Array.isArray(body) && typeof (body as { title?: unknown }).title === "string"
        ? (body as { title: string }).title
        : undefined;
    const existing = await listChatThreads(session.customerId, session.shopId);
    const chat = await createChatThread(
      session.customerId,
      session.shopId,
      title?.trim() || nextChatTitle(existing.map((row) => row.title)),
    );
    return NextResponse.json({ chat }, { status: 201 });
  } catch (err) {
    const failure = httpFailure(err);
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
