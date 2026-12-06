import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ConnectorCards } from "../app/owner/ConnectorsPanel";
import { CONNECTOR_CARDS, exportQuery, resolveCards, type ConnectorStatus } from "../app/owner/connectors-cards";
import { OWNER_AREAS, areaIdForTab } from "../app/owner/desk-areas";
import { OWNER_CHAT_VIEWS } from "../lib/owner-mode";
import { connectorStatuses } from "../lib/connectors/status";

const statuses: ConnectorStatus[] = [
  { id: "excel", name: "Excel / CSV", state: "ready", label: "Ready", note: "Export things." },
  { id: "google_sheets", name: "Google Sheets", state: "needs_setup", label: "Needs keys", note: "Set GOOGLE_SERVICE_ACCOUNT_JSON on the server." },
  { id: "telegram", name: "Telegram", state: "connected", label: "Connected", note: "Bot token is set." },
  { id: "razorpay", name: "Razorpay", state: "coming_soon", label: "Coming soon", note: "Needs a Razorpay account and API keys." },
];

const render = (list: ConnectorStatus[] | null, openId: string | null = null) =>
  renderToStaticMarkup(createElement(ConnectorCards, { statuses: list, shopId: "shop-1", openId, onToggle: () => undefined, onOpenHealth: () => undefined }));

describe("connectors panel", () => {
  it("has the ten cards", () => {
    expect(CONNECTOR_CARDS.map((c) => c.name)).toEqual([
      "Excel / CSV", "Tally", "Khatabook / OkCredit", "Telegram", "WhatsApp Business", "Email", "Google Sheets", "Razorpay", "UPI business apps", "ONDC / Google Business Profile",
    ]);
  });

  it("every status id used by a card exists in the server status list", () => {
    const ids = new Set(connectorStatuses().map((s) => s.id));
    for (const card of CONNECTOR_CARDS) for (const id of card.statusIds) expect(ids.has(id)).toBe(true);
  });

  it("renders chips from the status payload and disables Coming soon cards", () => {
    const html = render(statuses);
    expect(html).toContain("Connected");
    expect(html).toContain("Needs keys");
    expect(html).toContain("Ready");
    const soon = resolveCards(statuses).filter((c) => c.state === "coming_soon").map((c) => c.id);
    expect(soon).toEqual(["razorpay", "upi_apps", "ondc_gbp"]);
    expect(html.match(/data-soon="true"/g)?.length).toBe(3);
    expect(html.match(/<button[^>]*disabled=""[^>]*>Coming soon/g)?.length).toBe(3);
  });

  it("Google Sheets is a working card, not Coming soon, with a Needs keys hint", () => {
    const sheets = resolveCards(statuses).find((c) => c.id === "google_sheets");
    expect(sheets?.action).toBe("sheets");
    expect(sheets?.state).toBe("needs_setup");
    expect(render(statuses, "google_sheets")).toContain("Push to sheet");
    expect(render(statuses, "google_sheets")).toContain("Share the sheet with the service account email");
  });

  it("never invents a connected state when status failed to load", () => {
    const html = render(null);
    expect(html).toContain("Status unavailable");
    expect(html).not.toContain("Connected");
  });

  it("Khatabook and Tally bodies carry the unconfirmed-format warnings", () => {
    expect(render(statuses, "khatabook")).toContain("unconfirmed");
    expect(render(statuses, "tally")).toContain("not verified against a live install");
  });

  it("builds export queries with custom dates only for the custom period", () => {
    expect(exportQuery({ shopId: "s", period: "30d", from: "2026-01-01", to: "2026-01-02" })).toBe("shop_id=s&period=30d");
    expect(exportQuery({ shopId: "s", period: "custom", from: "2026-01-01", to: "2026-01-02" })).toBe("shop_id=s&period=custom&from=2026-01-01&to=2026-01-02");
  });
});

describe("connectors entry in both modes", () => {
  it("Normal mode has its own Connectors area and Chat mode a Connectors view after Scheduled", () => {
    expect(OWNER_AREAS.map((a) => a.id)).toContain("connectors");
    expect(areaIdForTab("connectors")).toBe("connectors");
    expect(OWNER_CHAT_VIEWS.indexOf("connectors")).toBe(OWNER_CHAT_VIEWS.indexOf("scheduled") + 1);
    const chat = readFileSync("app/owner/ChatMode.tsx", "utf8");
    expect(chat.indexOf('view: "connectors"')).toBeGreaterThan(chat.indexOf('view: "scheduled"'));
    const page = readFileSync("app/owner/page.tsx", "utf8");
    expect(page.match(/<ConnectorsPanel/g)?.length).toBe(2);
  });

  it("Normal and Chat mode share one sidebar and one resize handle", () => {
    const page = readFileSync("app/owner/page.tsx", "utf8");
    expect(page.match(/className="od-nav-resizer"/g)?.length).toBe(1);
    expect(page.match(/--od-nav-user/g)?.length).toBe(1);
  });
});

describe("sidebar resize cleanup", () => {
  it("removes drag listeners on pointercancel and unmount", async () => {
    const { readFileSync } = await import("fs");
    const src = readFileSync("app/owner/page.tsx", "utf8");
    expect(src).toContain('addEventListener("pointercancel"');
    expect(src).toContain('removeEventListener("pointercancel"');
    expect(src).toMatch(/useEffect\(\(\) => \(\) => navDragCleanup\.current\?\.\(\)/);
  });
});
