import { planReorder, type DailyQty } from "./rules/reorder";

export const ORDER_STATUS_FILTERS = [
  "all",
  "needs_name",
  "needs_clarification",
  "confirming_done",
  "awaiting_payment_choice",
  "held_for_counter",
  "upi_draft",
  "confirmed",
  "paid",
  "cancelled",
  "rejected",
] as const;

export type OrderStatusFilter = (typeof ORDER_STATUS_FILTERS)[number];

export type FilterableOrder = {
  id: string;
  status: string;
  customerName: string | null;
  rawText: string;
  totalDisplay?: string;
};

export type SkuSalesRow = {
  sku: string;
  name: string;
  qty: number;
  onHand: number;
  leadTimeDays: number;
  safetyDays: number;
  unitPricePaise: number;
  dailyQty: DailyQty[];
};

export type CoverRow = {
  sku: string;
  name: string;
  onHand: number;
  avgDaily: number;
  daysCover: number | null;
  horizonDays: number;
  shouldReorder: boolean;
  confidence: number;
  weekQty: number;
  suggestedQty: number;
};

export type StockAlert = {
  sku: string;
  name: string;
  onHand: number;
  daysCover: number | null;
  horizonDays: number;
  reason: "out_of_stock" | "low_cover";
  suggestedQty: number;
};

export type SalesSummary = {
  windowDays: number;
  endDay: string;
  startDay: string;
  unitsSold: number;
  observedSkuDays: number;
  orderCount: number;
  orderValuePaise: number;
  orderValueDisplay: string;
};

export type DailySalesSnapshot = {
  day: string;
  unitsSold: number;
  orderCount: number;
  orderValuePaise: number;
  orderValueDisplay: string;
};

/** Client-side search and status filter for the owner orders desk. */
export function filterOrders<T extends FilterableOrder>(
  orders: T[],
  opts: { query?: string; status?: string },
): T[] {
  const status = (opts.status ?? "all").trim() || "all";
  const needle = (opts.query ?? "").trim().toLowerCase();
  return orders.filter((order) => {
    if (status !== "all" && order.status !== status) return false;
    if (!needle) return true;
    const haystack = [order.customerName ?? "", order.rawText, order.id, order.status, order.totalDisplay ?? ""]
      .join(" ")
      .toLowerCase();
    return haystack.includes(needle);
  });
}

export function salesWindowDays(endDay: string, count = 7): string[] {
  const [year, month, day] = endDay.split("-").map(Number);
  const end = new Date(Date.UTC(year, (month || 1) - 1, day || 1));
  const days: string[] = [];
  for (let offset = count - 1; offset >= 0; offset -= 1) {
    const date = new Date(end);
    date.setUTCDate(end.getUTCDate() - offset);
    days.push(date.toISOString().slice(0, 10));
  }
  return days;
}

export function coverForSku(row: SkuSalesRow): CoverRow {
  const plan = planReorder({
    onHand: row.onHand,
    dailyQty: row.dailyQty,
    leadTimeDays: row.leadTimeDays,
    safetyDays: row.safetyDays,
    unitPricePaise: row.unitPricePaise,
  });
  const weekQty = row.dailyQty.reduce((sum, day) => sum + day.qty, 0);
  return {
    sku: row.sku,
    name: row.name,
    onHand: row.onHand,
    avgDaily: plan.avgDaily,
    daysCover: plan.daysCover,
    horizonDays: row.leadTimeDays + row.safetyDays,
    shouldReorder: plan.shouldReorder,
    confidence: plan.confidence,
    weekQty,
    suggestedQty: plan.suggestedQty,
  };
}

export function rankTopSkus(rows: CoverRow[], limit = 5): CoverRow[] {
  return [...rows]
    .sort((a, b) => {
      if (b.weekQty !== a.weekQty) return b.weekQty - a.weekQty;
      return a.sku.localeCompare(b.sku);
    })
    .slice(0, Math.max(0, limit));
}

export function stockAlertsFromCover(rows: CoverRow[]): StockAlert[] {
  const alerts: StockAlert[] = [];
  for (const row of rows) {
    if (row.onHand <= 0) {
      alerts.push({
        sku: row.sku,
        name: row.name,
        onHand: row.onHand,
        daysCover: row.daysCover,
        horizonDays: row.horizonDays,
        reason: "out_of_stock",
        suggestedQty: row.suggestedQty,
      });
      continue;
    }
    if (row.shouldReorder) {
      alerts.push({
        sku: row.sku,
        name: row.name,
        onHand: row.onHand,
        daysCover: row.daysCover,
        horizonDays: row.horizonDays,
        reason: "low_cover",
        suggestedQty: row.suggestedQty,
      });
    }
  }
  return alerts.sort((a, b) => {
    if (a.reason !== b.reason) return a.reason === "out_of_stock" ? -1 : 1;
    const aCover = a.daysCover ?? Number.POSITIVE_INFINITY;
    const bCover = b.daysCover ?? Number.POSITIVE_INFINITY;
    if (aCover !== bCover) return aCover - bCover;
    return a.sku.localeCompare(b.sku);
  });
}

export function formatCover(daysCover: number | null): string {
  if (daysCover == null) return "—";
  const rounded = Math.round(daysCover * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
}

export function formatPaiseDisplay(paise: number): string {
  const value = Number.isFinite(paise) ? paise : 0;
  return `₹${(value / 100).toFixed(2)}`;
}

export function buildSalesSummary(input: {
  endDay: string;
  unitsSold: number;
  observedSkuDays: number;
  orderCount: number;
  orderValuePaise: number;
  windowDays?: number;
}): SalesSummary {
  const windowDays = input.windowDays ?? 7;
  const days = salesWindowDays(input.endDay, windowDays);
  return {
    windowDays,
    endDay: days[days.length - 1] ?? input.endDay,
    startDay: days[0] ?? input.endDay,
    unitsSold: input.unitsSold,
    observedSkuDays: input.observedSkuDays,
    orderCount: input.orderCount,
    orderValuePaise: input.orderValuePaise,
    orderValueDisplay: formatPaiseDisplay(input.orderValuePaise),
  };
}

export function buildDailySalesSnapshot(input: {
  day: string;
  unitsSold: number;
  orderCount: number;
  orderValuePaise: number;
}): DailySalesSnapshot {
  return {
    day: input.day,
    unitsSold: input.unitsSold,
    orderCount: input.orderCount,
    orderValuePaise: input.orderValuePaise,
    orderValueDisplay: formatPaiseDisplay(input.orderValuePaise),
  };
}
