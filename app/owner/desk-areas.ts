/** Owner desk navigation: focused areas instead of one flat tab strip. */

export type OwnerTab = {
  value: string;
  label: string;
  mark: string;
  /** Short job line under the area hero. */
  blurb: string;
};

export type OwnerArea = {
  id: string;
  label: string;
  mark: string;
  tabs: readonly OwnerTab[];
};

export const OWNER_AREAS: readonly OwnerArea[] = [
  {
    id: "overview",
    label: "Overview",
    mark: "Ov",
    tabs: [
      {
        value: "overview",
        label: "Overview",
        mark: "Ov",
        blurb: "Pulse for sales, shelf, and channel health — jump to the job that needs you.",
      },
    ],
  },
  {
    id: "stock",
    label: "Stock",
    mark: "St",
    tabs: [
      {
        value: "stock",
        label: "Alerts & SKUs",
        mark: "St",
        blurb: "Restock and adjust on the row. Add SKUs here or via Catalogue AI.",
      },
      {
        value: "shelf",
        label: "Shelf",
        mark: "Sh",
        blurb: "Confirm reorder drafts, send vendor POs, and mark deliveries.",
      },
      {
        value: "catalogue",
        label: "Catalogue AI",
        mark: "Ca",
        blurb: "Chat to create, bulk-import, link vendors, or undo the last catalogue change.",
      },
      {
        value: "vendors",
        label: "Vendors",
        mark: "Ve",
        blurb: "Lead times and contacts that drive shelf checks and PO drafts.",
      },
      {
        value: "analytics",
        label: "Analytics",
        mark: "An",
        blurb: "Daily snapshot, seven-day cover, and top movers.",
      },
    ],
  },
  {
    id: "orders",
    label: "Orders",
    mark: "Or",
    tabs: [
      {
        value: "orders",
        label: "Incoming",
        mark: "Or",
        blurb: "Live counter lists — filter by status or search the raw text.",
      },
      {
        value: "messages",
        label: "Messages",
        mark: "Me",
        blurb: "Owner-bound notes from the messaging loop.",
      },
      {
        value: "activity",
        label: "Activity",
        mark: "Ac",
        blurb: "Catalogue, stock, and mail trust rows from the action log.",
      },
    ],
  },
  {
    id: "customers",
    label: "Customers",
    mark: "Cu",
    tabs: [
      {
        value: "customers",
        label: "Directory",
        mark: "Cu",
        blurb: "Names and contacts from Counter sign-up and chat peers.",
      },
    ],
  },
  {
    id: "channels",
    label: "Channels",
    mark: "Ch",
    tabs: [
      {
        value: "channels",
        label: "Health",
        mark: "Ch",
        blurb: "Inbound/outbound readiness for WhatsApp, Telegram, and email soft-fail.",
      },
      {
        value: "autonomy",
        label: "Autonomy",
        mark: "Au",
        blurb: "When the desk may auto-confirm reorders without you.",
      },
    ],
  },
] as const;

export const OWNER_TABS: readonly OwnerTab[] = OWNER_AREAS.flatMap((area) => area.tabs);

export function tabTitle(value: string): string {
  if (value === "catalogue") return "Catalogue AI";
  const tab = OWNER_TABS.find((item) => item.value === value);
  return tab?.label ?? "Overview";
}

export function tabBlurb(value: string): string {
  const tab = OWNER_TABS.find((item) => item.value === value);
  return tab?.blurb ?? "Owner desk.";
}

export function areaIdForTab(value: string): string {
  for (const area of OWNER_AREAS) {
    if (area.tabs.some((tab) => tab.value === value)) return area.id;
  }
  return "overview";
}

export function defaultTabForArea(areaId: string): string {
  const area = OWNER_AREAS.find((item) => item.id === areaId);
  return area?.tabs[0]?.value ?? "overview";
}
