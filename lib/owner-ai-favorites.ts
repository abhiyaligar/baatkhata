/** Pinned and suggested Owner AI chips. Labels are English like the original chips; prompts reach the tools in any language. */
export type OwnerAiFavorite = {
  id: string;
  label: string;
  prompt: string;
  kind: "text" | "photo";
};

export const OWNER_AI_DEFAULT_FAVORITES: OwnerAiFavorite[] = [
  { id: "whats-low", label: "What’s low?", prompt: "what’s low?", kind: "text" },
  { id: "draft-po", label: "Draft PO", prompt: "draft a vendor PO email for the lowest stock SKU", kind: "text" },
  { id: "add-photo", label: "Add from photo", prompt: "Add this pack as a new SKU", kind: "photo" },
  { id: "profit", label: "Profit", prompt: "what was my profit and margin this week?", kind: "text" },
  { id: "top-customers", label: "Top customers", prompt: "who are my top customers this month?", kind: "text" },
  { id: "sales-by-hour", label: "Sales by hour", prompt: "which hour of the day do I sell the most?", kind: "text" },
  { id: "slow-movers", label: "Slow movers", prompt: "which items have not sold in 30 days?", kind: "text" },
  { id: "udhaar", label: "Udhaar", prompt: "who owes me money (udhaar)?", kind: "text" },
  { id: "payables", label: "Payables", prompt: "which vendors do I need to pay, and how much?", kind: "text" },
  { id: "best-margin", label: "Best margin", prompt: "which items give me the best margin this month?", kind: "text" },
  { id: "price-suggestion", label: "Price suggestion", prompt: "what price should I keep for atta?", kind: "text" },
  { id: "clearance", label: "Clearance", prompt: "what should I put on clearance?", kind: "text" },
  { id: "daily-brief", label: "Daily brief", prompt: "show me my daily brief", kind: "text" },
  { id: "export-stock", label: "Stock Excel", prompt: "stock ka Excel bhejo", kind: "text" },
  { id: "send-summary", label: "Send summary", prompt: "send me today's summary on Telegram", kind: "text" },
];

/** Chips shown in the empty state before "More". The six most useful when the owner has not customised pins. */
export const HERO_DEFAULT_IDS: readonly string[] = ["whats-low", "udhaar", "profit", "draft-po", "daily-brief", "add-photo"];
export const HERO_CHIP_LIMIT = 8;
/** Follow-up chips under the last reply. */
export const THREAD_CHIP_LIMIT = 4;

export type FavoriteChips = { chips: OwnerAiFavorite[]; hiddenCount: number };

/**
 * Which chips to show. With nothing customised (every default pinned) the curated defaults show.
 * Otherwise the owner's pinned set shows, capped at `limit`. Expanded shows every favourite.
 * `hiddenCount` is how many more "More" would reveal.
 */
export function visibleFavorites(
  all: readonly OwnerAiFavorite[],
  pinnedIds: readonly string[],
  expanded: boolean,
  limit: number = HERO_CHIP_LIMIT,
): FavoriteChips {
  if (expanded) return { chips: [...all], hiddenCount: 0 };
  const pinned = all.filter((fav) => pinnedIds.includes(fav.id));
  const customised = pinned.length > 0 && pinned.length < all.length;
  const base = customised ? pinned : all.filter((fav) => HERO_DEFAULT_IDS.includes(fav.id));
  const chips = (base.length > 0 ? base : all).slice(0, Math.max(1, limit));
  return { chips, hiddenCount: Math.max(0, all.length - chips.length) };
}
