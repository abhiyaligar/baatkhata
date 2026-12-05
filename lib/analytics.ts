import { demandAdjustment } from "./rules/demand";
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
  /** Last day of the seven. When set, weekday and trend adjust the daily average. */
  endDay?: string;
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
  confidencePercent: number;
  confidenceReason: string;
};

export type StockAlert = {
  sku: string;
  name: string;
  onHand: number;
  daysCover: number | null;
  horizonDays: number;
  reason: "out_of_stock" | "low_cover";
  suggestedQty: number;
  confidencePercent: number;
  confidenceReason: string;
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
  const adjust = row.endDay
    ? demandAdjustment({
        dailyQty: row.dailyQty,
        endDay: row.endDay,
        horizonDays: row.leadTimeDays + row.safetyDays,
      })
    : { factor: 1, note: null };
  const plan = planReorder({
    demandFactor: adjust.factor,
    demandNote: adjust.note,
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
    confidencePercent: plan.confidencePercent,
    confidenceReason: plan.confidenceReason,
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
        confidencePercent: row.confidencePercent,
        confidenceReason: row.confidenceReason,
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
        confidencePercent: row.confidencePercent,
        confidenceReason: row.confidenceReason,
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

/** Statuses counted as sales value. Only "paid" has money in hand; the rest are still held. */
export const PAID_ORDER_STATUSES = ["paid"] as const;
export const HELD_ORDER_STATUSES = ["held_for_counter", "upi_draft", "confirmed"] as const;
/** Udhaar: goods handed over, money still owed. Counted as sales, never as paid. */
export const CREDIT_ORDER_STATUSES = ["on_credit"] as const;
export const COUNTED_ORDER_STATUSES = [...HELD_ORDER_STATUSES, ...CREDIT_ORDER_STATUSES, ...PAID_ORDER_STATUSES] as const;

export type ValuedOrder = { status: string; totalPaise: number };

export type PaidHeldSplit = {
  paidPaise: number;
  paidCount: number;
  heldPaise: number;
  heldCount: number;
  creditPaise: number;
  creditCount: number;
  totalPaise: number;
  paidDisplay: string;
  heldDisplay: string;
  creditDisplay: string;
};

/** Split order value into money received (paid), value still held (counter or UPI not yet paid) and value on credit (udhaar). */
export function splitPaidHeld(orders: ValuedOrder[]): PaidHeldSplit {
  let paidPaise = 0;
  let paidCount = 0;
  let heldPaise = 0;
  let heldCount = 0;
  let creditPaise = 0;
  let creditCount = 0;
  for (const order of orders) {
    const paise = Number.isFinite(order.totalPaise) ? order.totalPaise : 0;
    if ((PAID_ORDER_STATUSES as readonly string[]).includes(order.status)) {
      paidPaise += paise;
      paidCount += 1;
    } else if ((HELD_ORDER_STATUSES as readonly string[]).includes(order.status)) {
      heldPaise += paise;
      heldCount += 1;
    } else if ((CREDIT_ORDER_STATUSES as readonly string[]).includes(order.status)) {
      creditPaise += paise;
      creditCount += 1;
    }
  }
  return {
    paidPaise,
    paidCount,
    heldPaise,
    heldCount,
    creditPaise,
    creditCount,
    totalPaise: paidPaise + heldPaise + creditPaise,
    paidDisplay: formatPaiseDisplay(paidPaise),
    heldDisplay: formatPaiseDisplay(heldPaise),
    creditDisplay: formatPaiseDisplay(creditPaise),
  };
}

export type CustomerOrderValue = { customerId: string | null; customerName: string | null; status: string; totalPaise: number };
export type TopCustomer = {
  customerId: string;
  name: string;
  orderCount: number;
  valuePaise: number;
  valueDisplay: string;
};

/** Rank customers by counted order value. Orders without a customer are skipped. */
export function rankTopCustomers(orders: CustomerOrderValue[], limit = 5): TopCustomer[] {
  const byId = new Map<string, TopCustomer>();
  for (const order of orders) {
    if (!order.customerId) continue;
    if (!(COUNTED_ORDER_STATUSES as readonly string[]).includes(order.status)) continue;
    const row = byId.get(order.customerId) ?? {
      customerId: order.customerId,
      name: order.customerName?.trim() || "Customer",
      orderCount: 0,
      valuePaise: 0,
      valueDisplay: "",
    };
    row.orderCount += 1;
    row.valuePaise += Number.isFinite(order.totalPaise) ? order.totalPaise : 0;
    byId.set(order.customerId, row);
  }
  return [...byId.values()]
    .map((row) => ({ ...row, valueDisplay: formatPaiseDisplay(row.valuePaise) }))
    .sort((a, b) => b.valuePaise - a.valuePaise || a.name.localeCompare(b.name))
    .slice(0, Math.max(0, limit));
}

export type HourlySales = { hour: number; orderCount: number; valuePaise: number };

/** 24 buckets (shop-local hour 0 to 23) of counted order count and value. */
export function bucketHourlySales(orders: Array<{ hour: number; status: string; totalPaise: number }>): HourlySales[] {
  const buckets: HourlySales[] = Array.from({ length: 24 }, (_, hour) => ({ hour, orderCount: 0, valuePaise: 0 }));
  for (const order of orders) {
    if (!(COUNTED_ORDER_STATUSES as readonly string[]).includes(order.status)) continue;
    const bucket = buckets[Math.trunc(order.hour)];
    if (!bucket) continue;
    bucket.orderCount += 1;
    bucket.valuePaise += Number.isFinite(order.totalPaise) ? order.totalPaise : 0;
  }
  return buckets;
}

export type MarginLine = { revenuePaise: number; units: number; costPaise: number | null };
export type MarginSummary = {
  /** Null when no sold line has a cost set. */
  marginPaise: number | null;
  marginPercent: number | null;
  /** Share of revenue (0 to 1) from lines that have a cost. */
  coveredShare: number;
  marginDisplay: string | null;
};

/** Margin over only the lines that have a unit cost; lines without cost are left out, not guessed. */
export function summarizeMargin(lines: MarginLine[]): MarginSummary {
  let covered = 0;
  let total = 0;
  let margin = 0;
  for (const line of lines) {
    total += line.revenuePaise;
    if (line.costPaise == null) continue;
    covered += line.revenuePaise;
    margin += line.revenuePaise - Math.round(line.costPaise * line.units);
  }
  if (covered <= 0) return { marginPaise: null, marginPercent: null, coveredShare: 0, marginDisplay: null };
  return {
    marginPaise: margin,
    marginPercent: Math.round((margin / covered) * 1000) / 10,
    coveredShare: total > 0 ? Math.round((covered / total) * 100) / 100 : 0,
    marginDisplay: formatPaiseDisplay(margin),
  };
}
