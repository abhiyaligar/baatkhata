import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  OWNER_ONLY_CAPABILITIES,
  OWNER_ONLY_TOOL_NAMES,
  counterOwnerToolRefusalMessage,
  findOwnerScopedCounterFields,
  isOwnerOnlyTool,
} from "../lib/counter-guardrails";
import { OWNER_SKU_TOOLS } from "../lib/owner-assistant";
import { OWNER_SALES_TOOLS } from "../lib/owner-assistant-sales";
import { pathRequiresOwnerAuth } from "../lib/owner-auth";

const root = join(process.cwd());

describe("Counter owner-tool guardrails", () => {
  it("lists Owner AI tools Counter must never invoke", () => {
    const live = [
      ...OWNER_SKU_TOOLS.map((tool) => tool.function.name),
      ...OWNER_SALES_TOOLS.map((tool) => tool.function.name),
      "confirm_pending_action",
      "send_vendor_email",
    ];
    for (const name of live) {
      expect(OWNER_ONLY_TOOL_NAMES).toContain(name);
      expect(isOwnerOnlyTool(name)).toBe(true);
    }
    expect(isOwnerOnlyTool("add_to_cart")).toBe(false);
    expect(OWNER_ONLY_CAPABILITIES).toEqual(
      expect.arrayContaining(["owner_tools", "command_palette", "vendor_drafts", "analytics"]),
    );
  });

  it("detects smuggled Owner fields on Counter FormData", () => {
    const form = new FormData();
    form.set("shop_id", "11111111-1111-4111-8111-111111111111");
    form.set("text", "2 Maggi");
    form.set("confirm_action", JSON.stringify({ tool: "adjust_stock" }));
    form.set("tool", "list_skus");
    expect(findOwnerScopedCounterFields(form).sort()).toEqual(
      expect.arrayContaining(["confirm_action", "tool"]),
    );
    expect(counterOwnerToolRefusalMessage(["tool"])).toMatch(/Owner AI tools/);
  });

  it("keeps /api/owner/assistant behind owner auth", () => {
    expect(pathRequiresOwnerAuth("/api/owner/assistant", new URLSearchParams())).toBe(true);
    expect(pathRequiresOwnerAuth("/api/inbound", new URLSearchParams())).toBe(false);
    expect(pathRequiresOwnerAuth("/api/chats", new URLSearchParams())).toBe(false);
  });

  it("Counter page does not mount CommandPalette / Cmd+K", () => {
    const page = readFileSync(join(root, "app/counter/page.tsx"), "utf8");
    expect(page).not.toMatch(/CommandPalette/);
    expect(page).not.toMatch(/bk-cmdk/);
    expect(page).not.toMatch(/metaKey/);
    expect(page).not.toMatch(/KeyK/);
  });

  it("Owner assistant route enforces in-route session check", () => {
    const route = readFileSync(join(root, "app/api/owner/assistant/route.ts"), "utf8");
    expect(route).toMatch(/hasValidOwnerSession/);
    expect(route).toMatch(/requireOwnerAssistantSession/);
  });

  it("Counter inbound refuses owner-scoped fields", () => {
    const route = readFileSync(join(root, "app/api/inbound/route.ts"), "utf8");
    expect(route).toMatch(/findOwnerScopedCounterFields/);
    expect(route).toMatch(/counterOwnerToolRefusalMessage/);
  });
});
