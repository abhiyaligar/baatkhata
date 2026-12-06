/**
 * Which owner desk data sets a view needs. The desk loads a set the first time a view that needs it opens,
 * keeps it while the page is open, and refetches only the sets already loaded.
 */

export type DeskSection = "analytics" | "orders" | "vendors" | "channels" | "drafts" | "messages" | "ledger" | "autonomy";

const TAB_SECTIONS: Record<string, readonly DeskSection[]> = {
  // Onboarding checklist (orders, vendors, channel). Analytics stays because the nav badge counts stock alerts from it.
  overview: ["analytics", "orders", "vendors", "channels"],
  stock: ["analytics", "ledger", "vendors"],
  shelf: ["drafts"],
  analytics: ["analytics"],
  messages: ["messages"],
  autonomy: ["autonomy", "vendors"],
  channels: ["channels"],
};

export type DeskView = {
  mode: "normal" | "chat";
  tab: string;
  chatView: string;
  /** Search lists restock suggestions, which come from the stock alerts. */
  searchOpen?: boolean;
};

export function sectionsForView(view: DeskView): DeskSection[] {
  const out = new Set<DeskSection>();
  if (view.mode === "chat") {
    if (view.chatView === "context") for (const s of ["vendors", "analytics", "channels"] as const) out.add(s);
  } else {
    for (const s of TAB_SECTIONS[view.tab] ?? []) out.add(s);
  }
  if (view.searchOpen) out.add("analytics");
  return [...out];
}
