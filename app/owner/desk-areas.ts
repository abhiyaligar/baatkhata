/** Owner desk navigation: focused areas instead of one flat tab strip. */

export type OwnerIconKey =
  | "overview" | "stock" | "shelf" | "vendors" | "analytics"
  | "orders" | "messages" | "activity" | "customers" | "udhaar" | "payables" | "expenses" | "channels" | "autonomy" | "connectors";

export type OwnerTab = {
  value: string;
  label: string;
  icon: OwnerIconKey;
  /** Short job line under the area hero. */
  blurb: string;
};

export type OwnerArea = {
  id: string;
  label: string;
  icon: OwnerIconKey;
  tabs: readonly OwnerTab[];
};

export const OWNER_AREAS: readonly OwnerArea[] = [
  {
    id: "overview",
    label: "Overview",
    icon: "overview",
    tabs: [
      {
        value: "overview",
        label: "Overview",
        icon: "overview",
        blurb: "Pulse for sales, shelf, and channel health — jump to the job that needs you.",
      },
    ],
  },
  {
    id: "stock",
    label: "Stock",
    icon: "stock",
    tabs: [
      {
        value: "stock",
        label: "Alerts & SKUs",
        icon: "stock",
        blurb: "Restock low items inline, adjust counts, or add new SKUs directly to your catalogue.",
      },
      {
        value: "shelf",
        label: "Shelf",
        icon: "shelf",
        blurb: "Confirm reorder drafts, send vendor POs, and mark deliveries as received.",
      },
      {
        value: "vendors",
        label: "Vendors",
        icon: "vendors",
        blurb: "Lead times and contacts that drive shelf checks and PO drafts.",
      },
      {
        value: "analytics",
        label: "Analytics",
        icon: "analytics",
        blurb: "Daily snapshot, seven-day stock cover, and top moving items.",
      },
    ],
  },
  {
    id: "orders",
    label: "Orders",
    icon: "orders",
    tabs: [
      {
        value: "orders",
        label: "Incoming",
        icon: "orders",
        blurb: "Live counter lists — filter by payment status or search customer requests.",
      },
      {
        value: "messages",
        label: "Messages",
        icon: "messages",
        blurb: "Owner-bound notes and WhatsApp reorder drafts from the messaging loop.",
      },
      {
        value: "activity",
        label: "Activity",
        icon: "activity",
        blurb: "Catalogue, stock, and mail audit rows from the store action log.",
      },
    ],
  },
  {
    id: "customers",
    label: "Customers",
    icon: "customers",
    tabs: [
      {
        value: "customers",
        label: "Directory",
        icon: "customers",
        blurb: "Names and contacts from Counter sign-up and chat peers.",
      },
      {
        value: "udhaar",
        label: "Udhaar",
        icon: "udhaar",
        blurb: "Who owes you money: ledger, payments, and reminders.",
      },
    ],
  },
  {
    id: "payables",
    label: "Payables",
    icon: "payables",
    tabs: [
      {
        value: "payables",
        label: "Vendor dues",
        icon: "payables",
        blurb: "What you owe vendors: bills, payments, and what is overdue.",
      },
    ],
  },
  {
    id: "expenses",
    label: "Expenses",
    icon: "expenses",
    tabs: [
      {
        value: "expenses",
        label: "Expenses",
        icon: "expenses",
        blurb: "Tea, transport, rent and other counter costs, with Counter profit and Actual profit side by side.",
      },
    ],
  },
  {
    id: "channels",
    label: "Channels",
    icon: "channels",
    tabs: [
      {
        value: "channels",
        label: "Health",
        icon: "channels",
        blurb: "Inbound/outbound readiness for WhatsApp, Telegram, and email soft-fail.",
      },
      {
        value: "autonomy",
        label: "Autonomy",
        icon: "autonomy",
        blurb: "When the desk may auto-confirm reorders without you.",
      },
    ],
  },
  {
    id: "connectors",
    label: "Connectors",
    icon: "connectors",
    tabs: [
      {
        value: "connectors",
        label: "Connectors",
        icon: "connectors",
        blurb: "Export to Excel, CSV, Tally and Google Sheets, or import products and udhaar from a file.",
      },
    ],
  },
] as const;

export const OWNER_TABS: readonly OwnerTab[] = OWNER_AREAS.flatMap((area) => area.tabs);

/** Panels reachable only from Search (Ctrl K). They have no sidebar entry and load nothing until opened. */
export const OWNER_SEARCH_ONLY_TABS: readonly (OwnerTab & { areaId: string })[] = [
  {
    value: "phrases",
    label: "Phrases we could not match",
    icon: "activity",
    blurb: "What customers typed that no product matched. Link a phrase to a SKU to teach the counter.",
    areaId: "orders",
  },
];

export function tabTitle(value: string): string {
  const tab = OWNER_TABS.find((item) => item.value === value) ?? OWNER_SEARCH_ONLY_TABS.find((item) => item.value === value);
  return tab?.label ?? "Overview";
}

export function tabBlurb(value: string): string {
  const tab = OWNER_TABS.find((item) => item.value === value) ?? OWNER_SEARCH_ONLY_TABS.find((item) => item.value === value);
  return tab?.blurb ?? "Owner desk.";
}

export function areaIdForTab(value: string): string {
  const hidden = OWNER_SEARCH_ONLY_TABS.find((tab) => tab.value === value);
  if (hidden) return hidden.areaId;
  for (const area of OWNER_AREAS) {
    if (area.tabs.some((tab) => tab.value === value)) return area.id;
  }
  return "overview";
}

export function defaultTabForArea(areaId: string): string {
  const area = OWNER_AREAS.find((item) => item.id === areaId);
  return area?.tabs[0]?.value ?? "overview";
}
