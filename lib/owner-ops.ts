import { soldSkuLines } from "./sales-source";
import { expensesTotalPaise, profitPair } from "./owner-expenses";
import {
  bucketHourlySales,
  buildDailySalesSnapshot,
  COUNTED_ORDER_STATUSES,
  rankTopCustomers,
  splitPaidHeld,
  summarizeMargin,
  buildSalesSummary,
  coverForSku,
  formatCover,
  formatPaiseDisplay,
  rankTopSkus,
  salesWindowDays,
  stockAlertsFromCover,
  type CoverRow,
  type SkuSalesRow,
} from "./analytics";
import { getPool } from "./db";
import { loadTelegramConfig, ownerBotTokenValue, userBotToken } from "./telegram-config";
import { sendTelegramToOwner } from "./owner-channel-send";
import { loadWhatsAppConfig, whatsappPhoneNumberId, whatsappToken } from "./whatsapp-config";
import {
  channelEnv,
  channelGap,
  channelInboundReady,
  channelOutboundReady,
  formatVendorPoMessage,
  formatVendorPoSubject,
  missingBotEnv,
  parseChannel,
  parseTelegramBotKind,
  parseTelegramChatId,
  parseVendorChannel,
  providerFailureMessage,
  telegramInboundGap,
  vendorNotifyGap,
  whatsappInboundGap,
  type ShopChannel,
  type VendorChannel,
} from "./channels";
import { formatPaise } from "./agent/reply";
import { mailEnv, sendVendorEmail } from "./mail";
import { HttpError } from "./orders";
import { SHOP_TIMEZONE, sqlShopDate, sqlShopToday } from "./shop-time";
import { parseVendor } from "./vendors";
import { addBill } from "./vendor-payables";
import { likePattern } from "./pagination";
import { sendTelegramText } from "./webhooks/telegram";
import { sendWhatsAppText } from "./webhooks/whatsapp";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type Row = Record<string, unknown>;

function assertUuid(value: string, label: string): void {
  if (!UUID_RE.test(value)) throw new HttpError(400, `${label} must be a uuid`);
}

async function query(sql: string, params: unknown[] = []): Promise<Row[]> {
  const result = await getPool().query(sql, params);
  return result.rows;
}

function iso(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string" && value) return new Date(value).toISOString();
  return null;
}

function vendorDto(row: Row, products: Row[]): Record<string, unknown> {
  let preferredChannel: VendorChannel = "none";
  try {
    preferredChannel = parseVendorChannel(row.preferred_channel ?? "none");
  } catch {
    preferredChannel = "none";
  }
  return {
    id: String(row.id),
    shop_id: String(row.shop_id),
    name: String(row.name),
    lead_time_days: Number(row.lead_time_days ?? 0),
    phone: row.phone ? String(row.phone) : null,
    email: row.email ? String(row.email) : null,
    notes: row.notes ? String(row.notes) : null,
    preferred_channel: preferredChannel,
    telegram_chat_id: row.telegram_chat_id ? String(row.telegram_chat_id) : null,
    active: row.active !== false && row.active !== "f",
    credit_days: row.credit_days == null ? null : Number(row.credit_days),
    product_count: Number(row.product_count ?? 0),
    open_drafts: Number(row.open_drafts ?? 0),
    products: products.map((product) => ({
      sku: String(product.sku),
      name: String(product.name),
      on_hand: Number(product.on_hand ?? 0),
      price_paise: Math.round(Number(product.price_paise ?? 0)),
    })),
  };
}

async function productsFor(supplierId: string): Promise<Row[]> {
  return query(
    `SELECT sku, name, on_hand, price_paise FROM products
     WHERE supplier_id = $1 AND active = true ORDER BY sku`,
    [supplierId],
  );
}

const VENDOR_SELECT = `SELECT s.id, s.shop_id, s.name, s.lead_time_days, s.phone, s.email, s.notes, s.active,
            s.preferred_channel, s.telegram_chat_id, s.credit_days,
            (SELECT count(*)::int FROM products p WHERE p.supplier_id = s.id AND p.active = true) AS product_count,
            (SELECT count(*)::int FROM reorder_drafts d
              WHERE d.supplier_id = s.id AND d.status IN ('pending_owner', 'auto_created', 'confirmed')) AS open_drafts
     FROM suppliers s`;

export async function listVendors(shopId: string): Promise<Array<Record<string, unknown>>> {
  assertUuid(shopId, "shop_id");
  const rows = await query(`${VENDOR_SELECT} WHERE s.shop_id = $1 ORDER BY s.name ASC, s.id ASC`, [shopId]);
  const listed = [];
  for (const row of rows) {
    listed.push(vendorDto(row, await productsFor(String(row.id))));
  }
  return listed;
}

/** One page of vendors (name order), optionally filtered by a name, phone or email search. total counts every match. */
export async function listVendorsPage(
  shopId: string,
  page: { limit: number; offset: number },
  q = "",
): Promise<{ items: Array<Record<string, unknown>>; total: number; limit: number; offset: number }> {
  assertUuid(shopId, "shop_id");
  const args: unknown[] = [shopId];
  let filter = "";
  if (q.trim()) {
    args.push(likePattern(q));
    filter = ` AND (s.name ILIKE $2 OR s.phone ILIKE $2 OR s.email ILIKE $2)`;
  }
  const totalRows = await query(`SELECT count(*)::int AS total FROM suppliers s WHERE s.shop_id = $1${filter}`, args);
  const rows = await query(
    `${VENDOR_SELECT} WHERE s.shop_id = $1${filter} ORDER BY s.name ASC, s.id ASC LIMIT $${args.length + 1} OFFSET $${args.length + 2}`,
    [...args, page.limit, page.offset],
  );
  const items = [];
  for (const row of rows) {
    items.push(vendorDto(row, await productsFor(String(row.id))));
  }
  return { items, total: Number(totalRows[0]?.total ?? 0), limit: page.limit, offset: page.offset };
}

export async function createVendor(shopId: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  assertUuid(shopId, "shop_id");
  let fields;
  try {
    fields = parseVendor(body, false);
  } catch (err) {
    throw new HttpError(400, err instanceof Error ? err.message : "Invalid vendor");
  }
  const rows = await query(
    `INSERT INTO suppliers (shop_id, name, lead_time_days, phone, email, notes, active, preferred_channel, telegram_chat_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING id`,
    [
      shopId,
      fields.name,
      fields.leadTimeDays,
      fields.phone ?? null,
      fields.email ?? null,
      fields.notes ?? null,
      fields.active ?? true,
      fields.preferredChannel ?? "none",
      fields.telegramChatId ?? null,
    ],
  );
  const [vendor] = (await listVendors(shopId)).filter((item) => item.id === String(rows[0].id));
  return vendor;
}

export async function updateVendor(id: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  assertUuid(id, "vendor id");
  const existing = await query(`SELECT id, shop_id FROM suppliers WHERE id = $1`, [id]);
  if (existing.length === 0) throw new HttpError(404, "Vendor not found");
  let fields;
  try {
    fields = parseVendor(body, true);
  } catch (err) {
    throw new HttpError(400, err instanceof Error ? err.message : "Invalid vendor");
  }
  const sets: string[] = [];
  const params: unknown[] = [];
  const add = (column: string, value: unknown) => {
    params.push(value);
    sets.push(`${column} = $${params.length}`);
  };
  if (fields.name != null) add("name", fields.name);
  if (fields.leadTimeDays != null) add("lead_time_days", fields.leadTimeDays);
  if ("phone" in fields) add("phone", fields.phone);
  if ("email" in fields) add("email", fields.email);
  if ("notes" in fields) add("notes", fields.notes);
  if (fields.preferredChannel != null) add("preferred_channel", fields.preferredChannel);
  if ("telegramChatId" in fields) add("telegram_chat_id", fields.telegramChatId);
  if (fields.active != null) add("active", fields.active);
  if (sets.length === 0) throw new HttpError(400, "No vendor fields to update");
  params.push(id);
  await query(`UPDATE suppliers SET ${sets.join(", ")} WHERE id = $${params.length}`, params);
  const shopId = String(existing[0].shop_id);
  const [vendor] = (await listVendors(shopId)).filter((item) => item.id === id);
  return vendor;
}

export async function assignSku(vendorId: string, sku: string): Promise<Record<string, unknown>> {
  assertUuid(vendorId, "vendor id");
  const trimmed = sku.trim();
  if (!trimmed) throw new HttpError(400, "sku is required");
  const vendors = await query(`SELECT id, shop_id, active, name FROM suppliers WHERE id = $1`, [vendorId]);
  if (vendors.length === 0) throw new HttpError(404, "Vendor not found");
  if (vendors[0].active === false || vendors[0].active === "f") throw new HttpError(409, "Vendor is inactive");
  const shopId = String(vendors[0].shop_id);
  const existing = await query(
    `SELECT sku, name, supplier_id FROM products WHERE shop_id = $1 AND sku = $2`,
    [shopId, trimmed],
  );
  if (existing.length === 0) throw new HttpError(404, "Product not found in this shop");
  const previousSupplierId = String(existing[0]!.supplier_id);
  if (previousSupplierId === vendorId) {
    return {
      sku: String(existing[0]!.sku),
      name: String(existing[0]!.name),
      supplier_id: previousSupplierId,
      unchanged: true,
    };
  }
  const updated = await query(
    `UPDATE products SET supplier_id = $1
     WHERE shop_id = $2 AND sku = $3
     RETURNING sku, name, supplier_id`,
    [vendorId, shopId, trimmed],
  );
  if (updated.length === 0) throw new HttpError(404, "Product not found in this shop");
  await query(
    `INSERT INTO action_log (shop_id, actor, action, detail) VALUES ($1, 'owner', 'sku_linked', $2::jsonb)`,
    [
      shopId,
      JSON.stringify({
        sku: String(updated[0]!.sku),
        name: String(updated[0]!.name),
        supplier_id: vendorId,
        supplier_name: String(vendors[0]!.name ?? ""),
        previous_supplier_id: previousSupplierId,
        undo: {
          kind: "sku_linked",
          sku: String(updated[0]!.sku),
          previous_supplier_id: previousSupplierId,
          new_supplier_id: vendorId,
        },
      }),
    ],
  );
  return {
    sku: String(updated[0]!.sku),
    name: String(updated[0]!.name),
    supplier_id: String(updated[0]!.supplier_id),
    previous_supplier_id: previousSupplierId,
  };
}

function bool(value: unknown): boolean {
  return value === true || value === "t" || value === "true" || value === 1;
}

export async function getOwnerAnalytics(shopId: string): Promise<Record<string, unknown>> {
  assertUuid(shopId, "shop_id");
  const shops = await query(`SELECT id FROM shops WHERE id = $1`, [shopId]);
  if (shops.length === 0) throw new HttpError(404, "Shop not found");

  const todayRow = await query(`SELECT to_char(${sqlShopToday()}, 'YYYY-MM-DD') AS shop_today`);
  const shopToday = String(todayRow[0]?.shop_today ?? new Date().toISOString().slice(0, 10));
  const endRow = await query(
    `SELECT to_char(
       GREATEST(COALESCE(MAX(day), ${sqlShopToday()}), ${sqlShopToday()}),
       'YYYY-MM-DD'
     ) AS end_day
     FROM sales_daily WHERE shop_id = $1`,
    [shopId],
  );
  const endDay = String(endRow[0]?.end_day ?? shopToday);
  const days = salesWindowDays(endDay, 7);

  const products = await query(
    `SELECT p.id, p.sku, p.name, p.on_hand, p.price_paise, p.safety_days, s.lead_time_days
     FROM products p
     JOIN suppliers s ON s.id = p.supplier_id
     WHERE p.shop_id = $1 AND p.active = true
     ORDER BY p.sku ASC`,
    [shopId],
  );
  const sales = await query(
    `SELECT product_id, to_char(day, 'YYYY-MM-DD') AS day, qty, is_observed
     FROM sales_daily
     WHERE shop_id = $1 AND day BETWEEN $2::date AND $3::date`,
    [shopId, days[0], days[6]],
  );
  const orderStats = await query(
    `SELECT count(*)::int AS order_count, coalesce(sum(total_paise), 0)::bigint AS order_value_paise
     FROM orders
     WHERE shop_id = $1
       AND status IN ('held_for_counter', 'upi_draft', 'confirmed', 'paid')
       AND ${sqlShopDate("created_at")} BETWEEN $2::date AND $3::date`,
    [shopId, days[0], days[6]],
  );
  const dailyOrderStats = await query(
    `SELECT count(*)::int AS order_count, coalesce(sum(total_paise), 0)::bigint AS order_value_paise
     FROM orders
     WHERE shop_id = $1
       AND status IN ('held_for_counter', 'upi_draft', 'confirmed', 'paid')
       AND ${sqlShopDate("created_at")} = $2::date`,
    [shopId, shopToday],
  );
  const valuedOrders = await query(
    `SELECT o.status, o.total_paise, o.customer_id, c.name AS customer_name,
            EXTRACT(HOUR FROM (o.created_at AT TIME ZONE '${SHOP_TIMEZONE}'))::int AS hour
     FROM orders o LEFT JOIN customers c ON c.id = o.customer_id
     WHERE o.shop_id = $1 AND o.status = ANY($4::text[])
       AND ${sqlShopDate("o.created_at")} BETWEEN $2::date AND $3::date`,
    [shopId, days[0], days[6], [...COUNTED_ORDER_STATUSES]],
  );
  const marginRows = await soldSkuLines(shopId, days[0]!, days[6]!);
  const dailySalesPaise = (await soldSkuLines(shopId, shopToday, shopToday)).reduce((sum, row) => sum + row.revenue_paise, 0);
  const dailyUnitsRow = await query(
    `SELECT coalesce(sum(qty), 0)::numeric AS units
     FROM sales_daily
     WHERE shop_id = $1 AND day = $2::date`,
    [shopId, shopToday],
  );

  const coverRows: CoverRow[] = [];
  let unitsSold = 0;
  let observedSkuDays = 0;
  const dailyUnitsSold = Number(dailyUnitsRow[0]?.units ?? 0);
  for (const product of products) {
    const dailyQty = days.map((day) => {
      const row = sales.find((item) => String(item.product_id) === String(product.id) && String(item.day) === day);
      if (!row) return { qty: 0, isObserved: false };
      const qty = Number(row.qty ?? 0);
      const isObserved = bool(row.is_observed);
      return { qty, isObserved };
    });
    unitsSold += dailyQty.reduce((sum, day) => sum + day.qty, 0);
    observedSkuDays += dailyQty.filter((day) => day.isObserved).length;
    const skuRow: SkuSalesRow = {
      sku: String(product.sku),
      name: String(product.name),
      qty: dailyQty.reduce((sum, day) => sum + day.qty, 0),
      onHand: Number(product.on_hand ?? 0),
      leadTimeDays: Number(product.lead_time_days ?? 0),
      safetyDays: Number(product.safety_days ?? 0),
      unitPricePaise: Math.round(Number(product.price_paise ?? 0)),
      dailyQty,
      endDay: days[6],
    };
    coverRows.push(coverForSku(skuRow));
  }

  const topSkus = rankTopSkus(coverRows, 5);
  const alerts = stockAlertsFromCover(coverRows);
  const salesSummary = buildSalesSummary({
    endDay,
    unitsSold,
    observedSkuDays,
    orderCount: Number(orderStats[0]?.order_count ?? 0),
    orderValuePaise: Number(orderStats[0]?.order_value_paise ?? 0),
  });
  const daily = buildDailySalesSnapshot({
    day: shopToday,
    unitsSold: dailyUnitsSold,
    orderCount: Number(dailyOrderStats[0]?.order_count ?? 0),
    orderValuePaise: Number(dailyOrderStats[0]?.order_value_paise ?? 0),
  });

  const orderValues = valuedOrders.map((row) => ({
    status: String(row.status),
    totalPaise: Number(row.total_paise ?? 0),
  }));
  const split = splitPaidHeld(orderValues);
  const topCustomers = rankTopCustomers(
    valuedOrders.map((row) => ({
      customerId: row.customer_id ? String(row.customer_id) : null,
      customerName: row.customer_name ? String(row.customer_name) : null,
      status: String(row.status),
      totalPaise: Number(row.total_paise ?? 0),
    })),
    5,
  );
  const hourly = bucketHourlySales(
    valuedOrders.map((row) => ({
      hour: Number(row.hour ?? 0),
      status: String(row.status),
      totalPaise: Number(row.total_paise ?? 0),
    })),
  );
  const margin = summarizeMargin(
    marginRows.map((row) => ({ revenuePaise: row.revenue_paise, units: row.units, costPaise: row.cost_paise })),
  );
  // Counter profit = the margin above (sales - cost of goods). Actual profit takes the same 7 days of expenses off it.
  const profit = profitPair(margin.marginPaise, await expensesTotalPaise(shopId, days[0]!, days[6]!));

  return {
    shop_id: shopId,
    paid_held: {
      paid_paise: split.paidPaise,
      paid_count: split.paidCount,
      paid_display: split.paidDisplay,
      held_paise: split.heldPaise,
      held_count: split.heldCount,
      held_display: split.heldDisplay,
      credit_paise: split.creditPaise,
      credit_count: split.creditCount,
      credit_display: split.creditDisplay,
    },
    top_customers: topCustomers.map((row) => ({
      customer_id: row.customerId,
      name: row.name,
      order_count: row.orderCount,
      value_paise: row.valuePaise,
      value_display: row.valueDisplay,
    })),
    hourly_sales: hourly.map((row) => ({ hour: row.hour, order_count: row.orderCount, value_paise: row.valuePaise })),
    margin: {
      margin_paise: margin.marginPaise,
      margin_percent: margin.marginPercent,
      margin_display: margin.marginDisplay,
      covered_share: margin.coveredShare,
      placeholder_cost_skus: marginRows.filter((row) => row.cost_paise != null && row.cost_is_placeholder).length,
      counter_profit_display: profit.counter_profit_display,
      expenses_paise: profit.expenses_paise,
      expenses_display: profit.expenses_display,
      actual_profit_paise: profit.actual_profit_paise,
      actual_profit_display: profit.actual_profit_display,
    },
    sales: {
      window_days: salesSummary.windowDays,
      end_day: salesSummary.endDay,
      start_day: salesSummary.startDay,
      units_sold: salesSummary.unitsSold,
      observed_sku_days: salesSummary.observedSkuDays,
      order_count: salesSummary.orderCount,
      order_value_paise: salesSummary.orderValuePaise,
      order_value_display: salesSummary.orderValueDisplay,
      // sales_daily units x current price (lib/sales-source.ts); order_value_* above is the counted orders' own totals.
      sales_value_paise: marginRows.reduce((sum, row) => sum + row.revenue_paise, 0),
      sales_value_display: formatPaiseDisplay(marginRows.reduce((sum, row) => sum + row.revenue_paise, 0)),
    },
    daily: {
      day: daily.day,
      units_sold: daily.unitsSold,
      order_count: daily.orderCount,
      order_value_paise: daily.orderValuePaise,
      order_value_display: daily.orderValueDisplay,
      sales_value_paise: dailySalesPaise,
      sales_value_display: formatPaiseDisplay(dailySalesPaise),
    },
    top_skus: topSkus.map((row) => ({
      sku: row.sku,
      name: row.name,
      week_qty: row.weekQty,
      avg_daily: row.avgDaily,
      on_hand: row.onHand,
      days_cover: row.daysCover,
      days_cover_display: formatCover(row.daysCover),
      horizon_days: row.horizonDays,
      should_reorder: row.shouldReorder,
      confidence: row.confidence,
      confidence_percent: row.confidencePercent,
      confidence_reason: row.confidenceReason,
      suggested_qty: row.suggestedQty,
    })),
    cover: coverRows.map((row) => ({
      sku: row.sku,
      name: row.name,
      on_hand: row.onHand,
      avg_daily: row.avgDaily,
      week_qty: row.weekQty,
      days_cover: row.daysCover,
      days_cover_display: formatCover(row.daysCover),
      horizon_days: row.horizonDays,
      should_reorder: row.shouldReorder,
      confidence: row.confidence,
      confidence_percent: row.confidencePercent,
      confidence_reason: row.confidenceReason,
      suggested_qty: row.suggestedQty,
    })),
    stock_alerts: alerts.map((alert) => ({
      sku: alert.sku,
      name: alert.name,
      on_hand: alert.onHand,
      days_cover: alert.daysCover,
      days_cover_display: formatCover(alert.daysCover),
      horizon_days: alert.horizonDays,
      reason: alert.reason,
      confidence_percent: alert.confidencePercent,
      confidence_reason: alert.confidenceReason,
      suggested_qty: alert.suggestedQty,
    })),
    stock_alert_count: alerts.length,
  };
}

export async function listLedger(shopId: string): Promise<Array<Record<string, unknown>>> {
  assertUuid(shopId, "shop_id");
  const rows = await query(
    `SELECT l.id, l.delta, l.reason, l.order_id, l.created_at, p.sku, p.name
     FROM stock_ledger l
     JOIN products p ON p.id = l.product_id
     WHERE p.shop_id = $1
     ORDER BY l.created_at DESC, l.id DESC
     LIMIT 40`,
    [shopId],
  );
  return rows.map((row) => ({
    id: String(row.id),
    sku: String(row.sku),
    name: String(row.name),
    delta: Number(row.delta ?? 0),
    reason: String(row.reason),
    order_id: row.order_id ? String(row.order_id) : null,
    created_at: iso(row.created_at),
  }));
}

export async function listActivity(
  shopId: string,
  page: { limit: number; offset: number } = { limit: 60, offset: 0 },
): Promise<Array<Record<string, unknown>>> {
  assertUuid(shopId, "shop_id");
  const rows = await query(
    `SELECT id, actor, action, detail, created_at
     FROM action_log WHERE shop_id = $1
     ORDER BY created_at DESC, id DESC
     LIMIT $2 OFFSET $3`,
    [shopId, page.limit, page.offset],
  );
  return rows.map((row) => ({
    id: String(row.id),
    actor: String(row.actor),
    action: String(row.action),
    detail: row.detail ?? {},
    created_at: iso(row.created_at),
  }));
}

export async function countActivity(shopId: string): Promise<number> {
  assertUuid(shopId, "shop_id");
  const rows = await query(`SELECT count(*)::int AS total FROM action_log WHERE shop_id = $1`, [shopId]);
  return Number(rows[0]?.total ?? 0);
}

export async function getAutonomy(shopId: string): Promise<Record<string, unknown> | null> {
  assertUuid(shopId, "shop_id");
  const rows = await query(
    `SELECT id, shop_id, enabled, supplier_id, max_paise, min_confidence, daily_cap_paise
     FROM autonomy_rules WHERE shop_id = $1
     ORDER BY supplier_id NULLS FIRST, id
     LIMIT 1`,
    [shopId],
  );
  if (rows.length === 0) return null;
  const row = rows[0];
  return {
    id: String(row.id),
    shop_id: String(row.shop_id),
    enabled: row.enabled === true || row.enabled === "t",
    supplier_id: row.supplier_id ? String(row.supplier_id) : null,
    max_paise: Number(row.max_paise),
    min_confidence: Number(row.min_confidence),
    daily_cap_paise: row.daily_cap_paise == null ? null : Number(row.daily_cap_paise),
    sku_rules: (
      await query(
        `SELECT p.sku, r.blocked, r.max_paise FROM autonomy_sku_rules r
         JOIN products p ON p.id = r.product_id WHERE r.shop_id = $1 ORDER BY p.sku`,
        [shopId],
      )
    ).map((rule) => ({
      sku: String(rule.sku),
      blocked: rule.blocked === true || rule.blocked === "t",
      max_paise: rule.max_paise == null ? null : Number(rule.max_paise),
    })),
  };
}

export async function getChannel(shopId: string): Promise<Record<string, unknown>> {
  await loadTelegramConfig();
  await loadWhatsAppConfig();
  assertUuid(shopId, "shop_id");
  const shops = await query(`SELECT owner_phone FROM shops WHERE id = $1`, [shopId]);
  if (shops.length === 0) throw new HttpError(404, "Shop not found");
  const rows = await query(`SELECT channel, telegram_chat_id, telegram_bot FROM shop_channels WHERE shop_id = $1`, [shopId]);
  const channel = rows[0] ? parseChannel(rows[0].channel) : "none";
  const telegramBot = parseTelegramBotKind(rows[0]?.telegram_bot);
  const env = channelEnv();
  return {
    shop_id: shopId,
    channel,
    telegram_chat_id: rows[0]?.telegram_chat_id ? String(rows[0].telegram_chat_id) : null,
    telegram_bot: telegramBot,
    owner_phone: String(shops[0].owner_phone ?? ""),
    whatsapp: {
      configured: env.whatsapp && env.whatsappPhoneId,
      token_set: env.whatsapp,
      phone_number_id_set: env.whatsappPhoneId,
      verify_token_set: env.whatsappVerify,
      outbound_ready: channelOutboundReady("whatsapp"),
      inbound_ready: channelInboundReady("whatsapp"),
      inbound_gap: whatsappInboundGap(),
    },
    telegram: {
      configured: env.telegram,
      webhook_secret_set: env.telegramWebhookSecret,
      outbound_ready: channelOutboundReady("telegram"),
      inbound_ready: channelInboundReady("telegram"),
      inbound_gap: telegramInboundGap(),
      webhook_url: "/api/webhooks/telegram",
    },
    email: mailEnv(),
    gap: channelGap(channel, telegramBot),
  };
}

export async function saveChannel(shopId: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  assertUuid(shopId, "shop_id");
  const shops = await query(`SELECT id FROM shops WHERE id = $1`, [shopId]);
  if (shops.length === 0) throw new HttpError(404, "Shop not found");
  let channel: ShopChannel;
  let chatId: string | null;
  try {
    channel = parseChannel(body.channel);
    chatId = parseTelegramChatId(body.telegram_chat_id);
  } catch (err) {
    throw new HttpError(400, err instanceof Error ? err.message : "Invalid channel");
  }
  if (channel === "telegram" && !chatId) {
    throw new HttpError(400, "A Telegram chat id is required to send owner notes there.");
  }
  // The bot follows the chat id: an explicit value wins, an unchanged chat id keeps its bot, a new one is the customer bot.
  const existing = await query(`SELECT telegram_chat_id, telegram_bot FROM shop_channels WHERE shop_id = $1`, [shopId]);
  const keepSavedChat = chatId === null && channel !== "telegram" && existing[0]?.telegram_chat_id != null;
  const sameChat = keepSavedChat || (existing[0] && chatId !== null && String(existing[0].telegram_chat_id ?? "") === chatId);
  // Switching to WhatsApp or none sends a blank chat id. Keep the saved chat and its bot so switching back needs no /link.
  if (keepSavedChat) chatId = String(existing[0].telegram_chat_id);
  const bot = chatId === null ? "user" : "telegram_bot" in body ? parseTelegramBotKind(body.telegram_bot) : sameChat ? parseTelegramBotKind(existing[0].telegram_bot) : "user";
  await query(
    `INSERT INTO shop_channels (shop_id, channel, telegram_chat_id, telegram_bot)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (shop_id) DO UPDATE
       SET channel = EXCLUDED.channel, telegram_chat_id = EXCLUDED.telegram_chat_id,
           telegram_bot = EXCLUDED.telegram_bot, updated_at = now()`,
    [shopId, channel, chatId, bot],
  );
  return getChannel(shopId);
}

export async function probeChannel(shopId: string): Promise<Record<string, unknown>> {
  await loadTelegramConfig();
  await loadWhatsAppConfig();
  const saved = await getChannel(shopId);
  const channel = parseChannel(saved.channel);
  const gap = channelGap(channel, parseTelegramBotKind(saved.telegram_bot));
  if (channel === "none") throw new HttpError(400, "Choose WhatsApp or Telegram first.");
  if (gap) throw new HttpError(400, gap);
  if (channel === "telegram") return probeTelegram(parseTelegramBotKind(saved.telegram_bot));
  return probeWhatsApp();
}

async function probeTelegram(bot: "user" | "owner" = "user"): Promise<Record<string, unknown>> {
  await loadTelegramConfig();
  const token = bot === "owner" ? ownerBotTokenValue() : userBotToken();
  const response = await fetch(`https://api.telegram.org/bot${token}/getMe`);
  const body = (await response.json().catch(() => null)) as { ok?: boolean; result?: { username?: string }; description?: string } | null;
  if (!response.ok || !body?.ok) {
    throw new HttpError(502, providerFailureMessage("Telegram", body, "Telegram did not accept the bot token."));
  }
  return { ok: true, channel: "telegram", username: body.result?.username ?? null };
}

async function probeWhatsApp(): Promise<Record<string, unknown>> {
  const probe = await probeWhatsAppCloud();
  if (!probe.ok) throw new HttpError(502, probe.message);
  return { ok: true, channel: "whatsapp", display_phone_number: probe.display_phone_number };
}

export type WhatsAppProbe =
  | { ok: true; display_phone_number: string | null; verified_name: string | null }
  | { ok: false; message: string };

/**
 * Ask the Meta Graph API about the effective phone number id with the effective token (dashboard first, then env).
 * Never throws for provider or network failures; the message is short and scrubbed of secrets.
 */
export async function probeWhatsAppCloud(): Promise<WhatsAppProbe> {
  await loadWhatsAppConfig();
  const gap = missingBotEnv("whatsapp");
  if (gap) return { ok: false, message: gap };
  const token = whatsappToken();
  const phoneId = whatsappPhoneNumberId();
  let response: Response;
  try {
    response = await fetch(
      `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneId)}?fields=display_phone_number,verified_name`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
  } catch {
    return { ok: false, message: "Could not reach WhatsApp. Try again in a moment." };
  }
  const body = (await response.json().catch(() => null)) as {
    display_phone_number?: string;
    verified_name?: string;
    error?: unknown;
  } | null;
  if (!response.ok) {
    return { ok: false, message: providerFailureMessage("WhatsApp", body, "WhatsApp did not accept the token.") };
  }
  return {
    ok: true,
    display_phone_number: typeof body?.display_phone_number === "string" ? body.display_phone_number : null,
    verified_name: typeof body?.verified_name === "string" ? body.verified_name : null,
  };
}

export async function notifyOwner(shopId: string): Promise<Record<string, unknown>> {
  await loadTelegramConfig();
  await loadWhatsAppConfig();
  const saved = await getChannel(shopId);
  const channel = parseChannel(saved.channel);
  const gap = channelGap(channel, parseTelegramBotKind(saved.telegram_bot));
  if (channel === "none") throw new HttpError(400, "Choose WhatsApp or Telegram first.");
  if (gap) throw new HttpError(400, gap);
  const notes = await query(
    `SELECT body FROM messages WHERE shop_id = $1 AND audience = 'owner' AND direction = 'out' AND blocked = false
     ORDER BY created_at DESC LIMIT 1`,
    [shopId],
  );
  if (notes.length === 0) throw new HttpError(404, "There is no owner note to send.");
  const text = String(notes[0].body);
  try {
    if (channel === "telegram") {
      await sendTelegramToOwner(saved, text);
    } else {
      const to = String(saved.owner_phone ?? "");
      if (!to.replace(/\D/g, "")) throw new HttpError(400, "The shop has no owner phone for WhatsApp.");
      await sendWhatsAppText(to, text);
    }
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(502, err instanceof Error ? err.message : "Channel did not accept the note.");
  }
  return { ok: true, channel, sent: true };
}

export type VendorNotifyResult = {
  ok: boolean;
  sent: boolean;
  skipped: boolean;
  channel: VendorChannel;
  error: string | null;
  message: string | null;
};

/**
 * Send a purchase-order draft to the vendor on their preferred channel.
 * Telegram and/or email (legacy WhatsApp still accepted). Soft-fails when secrets/contact missing
 * unless requireSend is true. Mark delivered remains a separate ledger receive.
 */
export async function notifyVendorForReorder(
  id: string,
  options: { requireSend?: boolean } = {},
): Promise<VendorNotifyResult> {
  assertUuid(id, "reorder id");
  await loadTelegramConfig();
  await loadWhatsAppConfig();
  const requireSend = options.requireSend === true;
  const rows = await query(
    `SELECT d.id, d.shop_id, d.status, d.suggested_qty, d.supplier_id,
            p.sku, p.name AS product_name, p.unit, p.price_paise,
            s.name AS vendor_name, s.phone, s.email, s.preferred_channel, s.telegram_chat_id,
            sh.name AS shop_name
     FROM reorder_drafts d
     JOIN products p ON p.id = d.product_id
     JOIN suppliers s ON s.id = d.supplier_id
     JOIN shops sh ON sh.id = d.shop_id
     WHERE d.id = $1`,
    [id],
  );
  if (rows.length === 0) throw new HttpError(404, "Reorder draft not found");
  const status = String(rows[0].status);
  if (status !== "confirmed" && status !== "auto_created") {
    throw new HttpError(409, "Confirm the purchase before sending it to the vendor.");
  }

  let preferredChannel: VendorChannel = "none";
  try {
    preferredChannel = parseVendorChannel(rows[0].preferred_channel ?? "none");
  } catch {
    preferredChannel = "none";
  }
  const contact = {
    preferredChannel,
    phone: rows[0].phone ? String(rows[0].phone) : null,
    telegramChatId: rows[0].telegram_chat_id ? String(rows[0].telegram_chat_id) : null,
    email: rows[0].email ? String(rows[0].email) : null,
  };

  const shopId = String(rows[0].shop_id);
  const sku = String(rows[0].sku);
  const vendorEmail = contact.email;

  async function logVendorMail(
    action: "vendor_email_sent" | "vendor_email_skipped" | "vendor_email_failed",
    detail: Record<string, unknown>,
  ): Promise<void> {
    if (preferredChannel !== "email") return;
    try {
      await query(
        `INSERT INTO action_log (shop_id, actor, action, detail) VALUES ($1, 'owner', $2, $3::jsonb)`,
        [
          shopId,
          action,
          JSON.stringify({
            reorder_id: id,
            sku,
            channel: preferredChannel,
            email: vendorEmail,
            ...detail,
          }),
        ],
      );
    } catch (err) {
      console.error("vendor email action_log failed", err instanceof Error ? err.message : err);
    }
  }

  if (preferredChannel === "none" && !requireSend) {
    return { ok: true, sent: false, skipped: true, channel: "none", error: null, message: null };
  }

  const gap = vendorNotifyGap(contact);
  if (gap) {
    if (preferredChannel === "email") {
      const reason = /MAIL_FROM|RESEND|SENDGRID/i.test(gap) ? "not_configured" : "no_recipient";
      await logVendorMail("vendor_email_skipped", { sent: false, reason, detail: gap });
    }
    if (requireSend) throw new HttpError(400, gap);
    return { ok: false, sent: false, skipped: false, channel: preferredChannel, error: gap, message: null };
  }

  const qty = Number(rows[0].suggested_qty ?? 0);
  const price = Math.round(Number(rows[0].price_paise ?? 0));
  const lineCost = Math.round(qty * price);
  const po = {
    shopName: String(rows[0].shop_name),
    vendorName: String(rows[0].vendor_name),
    sku,
    productName: String(rows[0].product_name),
    qty,
    unit: String(rows[0].unit ?? ""),
    lineCostDisplay: formatPaise(lineCost),
    reorderId: id,
  };
  const text = formatVendorPoMessage(po);

  try {
    if (preferredChannel === "telegram") {
      await sendTelegramText(String(contact.telegramChatId ?? ""), text);
    } else if (preferredChannel === "email") {
      const sent = await sendVendorEmail({
        to: String(contact.email ?? ""),
        subject: formatVendorPoSubject(po),
        text,
      });
      const mail = mailEnv();
      await logVendorMail("vendor_email_sent", {
        sent: true,
        provider: mail.resend ? "resend" : mail.sendgrid ? "sendgrid" : "email",
        message_id: sent.id,
        subject: formatVendorPoSubject(po),
      });
    } else {
      await sendWhatsAppText(String(contact.phone ?? ""), text);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "Channel did not accept the PO.";
    if (preferredChannel === "email") {
      const softConfigured = /MAIL_FROM|RESEND|SENDGRID|not configured/i.test(message);
      await logVendorMail(softConfigured ? "vendor_email_skipped" : "vendor_email_failed", {
        sent: false,
        reason: softConfigured ? "not_configured" : "provider_error",
        detail: message,
      });
    }
    if (requireSend) throw new HttpError(502, message);
    return { ok: false, sent: false, skipped: false, channel: preferredChannel, error: message, message: text };
  }

  const ownerNote = `${sku} PO sent to vendor on ${preferredChannel}.`;
  await query(
    `INSERT INTO action_log (shop_id, actor, action, detail) VALUES ($1, 'owner', 'reorder_vendor_notified', $2::jsonb)`,
    [shopId, JSON.stringify({ reorder_id: id, sku, channel: preferredChannel, supplier_called: false })],
  );
  await query(
    `INSERT INTO messages (shop_id, reorder_id, direction, audience, language, body, blocked, payload)
     VALUES ($1, $2, 'out', 'owner', 'hinglish', $3, false, $4::jsonb)`,
    [
      shopId,
      id,
      ownerNote,
      JSON.stringify({ reorder_id: id, status, channel: preferredChannel, vendor_notified: true, po_body: text }),
    ],
  );

  return { ok: true, sent: true, skipped: false, channel: preferredChannel, error: null, message: text };
}

/** Optional vendor bill recorded together with a delivery. Never created unless the owner asks for it. */
export type DeliveryBill = { amountPaise: number; billNo?: string | null; dueDate?: string | null; note?: string | null };

export async function receiveReorder(id: string, qtyInput?: number, bill?: DeliveryBill | null): Promise<Record<string, unknown>> {
  assertUuid(id, "reorder id");
  const rows = await query(
    `SELECT d.id, d.shop_id, d.status, d.suggested_qty, d.product_id, d.supplier_id, p.sku
     FROM reorder_drafts d JOIN products p ON p.id = d.product_id WHERE d.id = $1`,
    [id],
  );
  if (rows.length === 0) throw new HttpError(404, "Reorder draft not found");
  const status = String(rows[0].status);
  if (status !== "confirmed" && status !== "auto_created") {
    throw new HttpError(409, "Only a confirmed purchase can be marked delivered.");
  }
  const suggested = Number(rows[0].suggested_qty ?? 0);
  const qty = qtyInput == null ? suggested : qtyInput;
  if (!Number.isFinite(qty) || qty <= 0) throw new HttpError(400, "Delivery qty must be greater than 0.");
  const shopId = String(rows[0].shop_id);
  const productId = String(rows[0].product_id);
  const sku = String(rows[0].sku);
  let billRecorded: Awaited<ReturnType<typeof addBill>> | null = null;
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await client.query(`SELECT id FROM products WHERE id = $1 FOR UPDATE`, [productId]);
    const updated = await client.query(
      `UPDATE reorder_drafts SET status = 'delivered', resolved_at = COALESCE(resolved_at, clock_timestamp())
       WHERE id = $1 AND status = $2 RETURNING id`,
      [id, status],
    );
    if (updated.rows.length === 0) throw new HttpError(409, "Only a confirmed purchase can be marked delivered.");
    await client.query(`UPDATE products SET on_hand = on_hand + $1::numeric WHERE id = $2`, [qty, productId]);
    await client.query(
      `INSERT INTO stock_ledger (product_id, delta, reason) VALUES ($1, $2::numeric, 'delivery')`,
      [productId, qty],
    );
    await client.query(
      `INSERT INTO action_log (shop_id, actor, action, detail) VALUES ($1, 'owner', 'reorder_delivered', $2::jsonb)`,
      [shopId, JSON.stringify({ reorder_id: id, sku, qty, supplier_called: false })],
    );
    await client.query(
      `INSERT INTO messages (shop_id, reorder_id, direction, audience, language, body, blocked, payload)
       VALUES ($1, $2, 'out', 'owner', 'hinglish', $3, false, $4::jsonb)`,
      [shopId, id, `${sku} delivery recorded. Qty ${qty}. Supplier ko call nahi kiya.`, JSON.stringify({ reorder_id: id, status: "delivered", qty })],
    );
    // The bill is part of the same transaction: a duplicate bill for this purchase order fails the whole delivery.
    if (bill) {
      billRecorded = await addBill(shopId, String(rows[0].supplier_id), bill.amountPaise, {
        client,
        reorderId: id,
        billNo: bill.billNo,
        dueDate: bill.dueDate,
        note: bill.note,
        createdBy: "owner",
      });
    }
    await client.query("COMMIT");
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      /* keep the original error */
    }
    throw err;
  } finally {
    client.release();
  }
  return billRecorded
    ? { id, sku, qty, status: "delivered", bill: { id: billRecorded.id, amount_paise: bill!.amountPaise, due_date: billRecorded.due_date, vendor_balance_paise: billRecorded.balance_paise } }
    : { id, sku, qty, status: "delivered" };
}
