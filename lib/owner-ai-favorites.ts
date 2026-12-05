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
  { id: "send-summary", label: "Send summary", prompt: "send me today's summary on Telegram", kind: "text" },
];
