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
});
