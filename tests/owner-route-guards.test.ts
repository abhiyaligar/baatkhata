import { describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));

const post = (body: unknown) =>
  new Request("http://localhost/x", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
const ctx = { params: Promise.resolve({ id: "00000000-0000-4000-8000-000000000000" }) };

describe("owner routes refuse a request without an owner session, even if the proxy is bypassed", () => {
  it("order action", async () => {
    const { POST } = await import("../app/api/owner/orders/[id]/route");
    expect((await POST(post({ action: "cancel" }), ctx)).status).toBe(401);
  });
  it("order message", async () => {
    const { POST } = await import("../app/api/owner/orders/[id]/message/route");
    expect((await POST(post({ message: "hi" }), ctx)).status).toBe(401);
  });
  it("customer archive and merge", async () => {
    const { POST } = await import("../app/api/customers/route");
    expect((await POST(post({ shop_id: "x", id: "y", action: "archive" }))).status).toBe(401);
  });
  it("udhaar list, ledger, actions, reversal", async () => {
    const list = await import("../app/api/owner/udhaar/route");
    const detail = await import("../app/api/owner/udhaar/[customerId]/route");
    const entry = await import("../app/api/owner/udhaar/entries/[entryId]/route");
    const get = new Request("http://localhost/x?shop_id=x");
    const entryCtx = { params: Promise.resolve({ entryId: "00000000-0000-4000-8000-000000000000" }) };
    const customerCtx = { params: Promise.resolve({ customerId: "00000000-0000-4000-8000-000000000000" }) };
    expect((await list.GET(get)).status).toBe(401);
    expect((await detail.GET(get, customerCtx)).status).toBe(401);
    expect((await detail.POST(post({ shop_id: "x", action: "add_credit", amount_rupees: 5 }), customerCtx)).status).toBe(401);
    expect((await detail.POST(post({ shop_id: "x", action: "send_reminder" }), customerCtx)).status).toBe(401);
    expect((await entry.POST(post({ shop_id: "x" }), entryCtx)).status).toBe(401);
  });
  it("badge counts", async () => {
    const { GET } = await import("../app/api/owner/counts/route");
    expect((await GET(new Request("http://localhost/x?shop_id=x"))).status).toBe(401);
  });
  it("warm-up status", async () => {
    const { GET } = await import("../app/api/owner/warmup-status/route");
    expect((await GET()).status).toBe(401);
  });
  it("daily brief settings, preview, send-now", async () => {
    const settings = await import("../app/api/owner/daily-brief/route");
    const preview = await import("../app/api/owner/daily-brief/preview/route");
    const sendNow = await import("../app/api/owner/daily-brief/send-now/route");
    expect((await settings.GET(new Request("http://localhost/x?shop_id=x"))).status).toBe(401);
    expect((await settings.PUT(post({ shop_id: "x", enabled: false }))).status).toBe(401);
    expect((await preview.GET(new Request("http://localhost/x?shop_id=x"))).status).toBe(401);
    expect((await sendNow.POST(post({ shop_id: "x" }))).status).toBe(401);
  });
  it("vendor payables list, ledger, actions, reversal", async () => {
    const list = await import("../app/api/owner/vendor-payables/route");
    const detail = await import("../app/api/owner/vendor-payables/[vendorId]/route");
    const entry = await import("../app/api/owner/vendor-payables/entries/[entryId]/route");
    const get = new Request("http://localhost/x?shop_id=x");
    const entryCtx = { params: Promise.resolve({ entryId: "00000000-0000-4000-8000-000000000000" }) };
    const vendorCtx = { params: Promise.resolve({ vendorId: "00000000-0000-4000-8000-000000000000" }) };
    expect((await list.GET(get)).status).toBe(401);
    expect((await detail.GET(get, vendorCtx)).status).toBe(401);
    expect((await detail.POST(post({ shop_id: "x", action: "add_bill", amount_rupees: 5 }), vendorCtx)).status).toBe(401);
    expect((await entry.POST(post({ shop_id: "x" }), entryCtx)).status).toBe(401);
  });
});
