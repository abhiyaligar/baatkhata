/**
 * Owner assistant ops helpers: confirm-then-act plans, session memory, activity lines.
 */
import { randomUUID } from "crypto";
import { formatPaise } from "./agent/reply";
import { formatVendorPoMessage, formatVendorPoSubject } from "./channels";
import { getPool } from "./db";
import { HttpError } from "./http-error";
import { mailEnv, sendVendorEmail } from "./mail";
import { listOrders, restockSku } from "./orders";
import { getOwnerAnalytics, listVendors, notifyVendorForReorder } from "./owner-ops";
import { getProductBySku, updateProduct } from "./products";

export type OwnerSessionMemory = {
  last_sku: string | null;
  last_vendor_id: string | null;
  last_vendor_name: string | null;
};

export type PendingOwnerAction = {
  id: string;
  tool: "adjust_stock" | "restock_sku" | "update_sku_price" | "send_vendor_email";
  summary: string;
  args: Record<string, unknown>;
};

export type OpsToolResult = {
  ok: boolean;
  content: string;
  summary: string;
  pending?: PendingOwnerAction | null;
  activity_line?: string | null;
  session_patch?: Partial<OwnerSessionMemory>;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function emptySessionMemory(): OwnerSessionMemory {
  return { last_sku: null, last_vendor_id: null, last_vendor_name: null };
}

export function normalizeSessionMemory(value: unknown): OwnerSessionMemory {
  const base = emptySessionMemory();
  if (!value || typeof value !== "object" || Array.isArray(value)) return base;
  const row = value as Record<string, unknown>;
  return {
    last_sku: typeof row.last_sku === "string" && row.last_sku.trim() ? row.last_sku.trim() : null,
    last_vendor_id:
      typeof row.last_vendor_id === "string" && UUID_RE.test(row.last_vendor_id.trim())
        ? row.last_vendor_id.trim()
        : null,
    last_vendor_name:
      typeof row.last_vendor_name === "string" && row.last_vendor_name.trim()
        ? row.last_vendor_name.trim()
        : null,
  };
}

export function mergeSessionMemory(
  current: OwnerSessionMemory,
  patch?: Partial<OwnerSessionMemory> | null,
): OwnerSessionMemory {
  if (!patch) return current;
  return {
    last_sku: patch.last_sku !== undefined ? patch.last_sku : current.last_sku,
    last_vendor_id: patch.last_vendor_id !== undefined ? patch.last_vendor_id : current.last_vendor_id,
    last_vendor_name:
      patch.last_vendor_name !== undefined ? patch.last_vendor_name : current.last_vendor_name,
  };
}

export function parsePendingAction(value: unknown): PendingOwnerAction | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const tool = row.tool;
  if (
    tool !== "adjust_stock" &&
    tool !== "restock_sku" &&
    tool !== "update_sku_price" &&
    tool !== "send_vendor_email"
  ) {
    return null;
  }
  const id = typeof row.id === "string" && row.id.trim() ? row.id.trim() : randomUUID();
  const summary = typeof row.summary === "string" ? row.summary : "Confirm this change";
  const args =
    row.args && typeof row.args === "object" && !Array.isArray(row.args)
      ? (row.args as Record<string, unknown>)
      : {};
  return { id, tool, summary, args };
}

export function looksLikeConfirmation(text: string): boolean {
  const trimmed = text.trim().toLowerCase();
  if (!trimmed) return false;
  return /^(yes|y|ok|okay|confirm|confirmed|do it|go ahead|send it|please do|haan|ha|han|हाँ|हां|ठीक|sahi|kar do|karo)\b/.test(
    trimmed,
  );
}

export function looksLikeCancellation(text: string): boolean {
  const trimmed = text.trim().toLowerCase();
  if (!trimmed) return false;
  return /^(no|n|cancel|stop|nah|nope|never mind|nevermind|mat|नहीं|ना|cancel that|don't|do not)\b/.test(
    trimmed,
  );
}

/**
 * Short follow-ups that mean absolute on-hand for the session last SKU,
 * e.g. "make it 50", "set it to 12", "on hand 8".
 */
export function parseMakeItOnHand(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const match = trimmed.match(
    /^(?:make it|set(?: it)?(?: to)?|on hand|stock)\s+(\d+(?:\.\d+)?)\s*(?:on hand|units?|pcs?)?\.?$/i,
  );
  if (!match) return null;
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value < 0) return null;
  return value;
}

export function looksLikeRestockIt(text: string): boolean {
  return /^(restock(?: it)?|reorder(?: it)?)\.?$/i.test(text.trim());
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  return {};
}

function makePending(
  tool: PendingOwnerAction["tool"],
  summary: string,
  args: Record<string, unknown>,
): PendingOwnerAction {
  return { id: randomUUID(), tool, summary, args };
}

async function resolveSku(
  shopId: string,
  skuArg: unknown,
  session: OwnerSessionMemory,
): Promise<string> {
  const fromArg = typeof skuArg === "string" ? skuArg.trim() : "";
  const sku = fromArg || session.last_sku || "";
  if (!sku) throw new HttpError(400, "sku is required (or refer to the last SKU in this chat)");
  const product = await getProductBySku(shopId, sku);
  return String(product.sku);
}

async function resolveVendor(
  shopId: string,
  supplierId?: string,
  vendorName?: string,
  session?: OwnerSessionMemory,
): Promise<{ id: string; name: string; email: string | null }> {
  const vendors = await listVendors(shopId);
  if (supplierId?.trim()) {
    const match = vendors.find((row) => String(row.id) === supplierId.trim());
    if (!match) throw new HttpError(404, "Vendor not found");
    return {
      id: String(match.id),
      name: String(match.name),
      email: match.email ? String(match.email) : null,
    };
  }
  const name = vendorName?.trim() || session?.last_vendor_name || "";
  if (name) {
    const needle = name.toLowerCase();
    const exact = vendors.filter((row) => String(row.name).toLowerCase() === needle);
    if (exact.length === 1) {
      return {
        id: String(exact[0]!.id),
        name: String(exact[0]!.name),
        email: exact[0]!.email ? String(exact[0]!.email) : null,
      };
    }
    const fuzzy = vendors.filter((row) => String(row.name).toLowerCase().includes(needle));
    if (fuzzy.length === 1) {
      return {
        id: String(fuzzy[0]!.id),
        name: String(fuzzy[0]!.name),
        email: fuzzy[0]!.email ? String(fuzzy[0]!.email) : null,
      };
    }
    if (fuzzy.length === 0 && exact.length === 0) throw new HttpError(404, `No vendor named ${name}`);
    throw new HttpError(409, `Multiple vendors match ${name}; pass supplier_id`);
  }
  if (session?.last_vendor_id) {
    const match = vendors.find((row) => String(row.id) === session.last_vendor_id);
    if (match) {
      return {
        id: String(match.id),
        name: String(match.name),
        email: match.email ? String(match.email) : null,
      };
    }
  }
  throw new HttpError(400, "supplier_id or vendor_name is required");
}

export async function proposeAdjustStock(
  shopId: string,
  args: Record<string, unknown>,
  session: OwnerSessionMemory,
): Promise<OpsToolResult> {
  const sku = await resolveSku(shopId, args.sku, session);
  const product = await getProductBySku(shopId, sku);
  const current = Number(product.on_hand ?? 0);
  const hasDelta = typeof args.delta === "number" && Number.isFinite(args.delta);
  const hasOnHand = typeof args.on_hand === "number" && Number.isFinite(args.on_hand);
  if (!hasDelta && !hasOnHand) {
    return {
      ok: false,
      content: JSON.stringify({ error: "Pass delta or on_hand" }),
      summary: "Need delta or on_hand",
    };
  }
  const next = hasOnHand
    ? Math.max(0, Number(args.on_hand))
    : Math.max(0, current + Number(args.delta));
  const delta = next - current;
  if (delta === 0) {
    return {
      ok: false,
      content: JSON.stringify({ error: "On hand is already that value", sku, on_hand: current }),
      summary: `${sku} already at ${current}`,
      session_patch: { last_sku: sku },
    };
  }
  const signed = delta > 0 ? `+${delta}` : String(delta);
  const summary = `Set ${sku} on hand ${current} → ${next} (${signed})`;
  const pending = makePending("adjust_stock", summary, { sku, on_hand: next, delta });
  return {
    ok: true,
    content: JSON.stringify({
      needs_confirmation: true,
      plan: pending,
      current_on_hand: current,
      next_on_hand: next,
      delta,
    }),
    summary: `Awaiting confirm: ${summary}`,
    pending,
    session_patch: { last_sku: sku },
  };
}

export async function proposeRestockSku(
  shopId: string,
  args: Record<string, unknown>,
  session: OwnerSessionMemory,
): Promise<OpsToolResult> {
  const sku = await resolveSku(shopId, args.sku, session);
  const analytics = await getOwnerAnalytics(shopId);
  const alerts = Array.isArray(analytics.stock_alerts) ? analytics.stock_alerts : [];
  const alert = alerts.find((row) => {
    const item = asRecord(row);
    return typeof item.sku === "string" && item.sku.toUpperCase() === sku.toUpperCase();
  });
  const suggested =
    alert && typeof asRecord(alert).suggested_qty === "number"
      ? Number(asRecord(alert).suggested_qty)
      : null;
  const summary =
    suggested != null && suggested > 0
      ? `Restock ${sku} (suggested +${suggested})`
      : `Restock ${sku} (confirm open PO draft)`;
  const pending = makePending("restock_sku", summary, { sku, suggested_qty: suggested });
  return {
    ok: true,
    content: JSON.stringify({
      needs_confirmation: true,
      plan: pending,
      alert: alert ?? null,
    }),
    summary: `Awaiting confirm: ${summary}`,
    pending,
    session_patch: { last_sku: sku },
  };
}

export async function proposePriceUpdate(
  shopId: string,
  sku: string,
  args: Record<string, unknown>,
): Promise<OpsToolResult> {
  const product = await getProductBySku(shopId, sku);
  const priceRupees = typeof args.price_rupees === "number" ? args.price_rupees : undefined;
  const pricePaise = typeof args.price_paise === "number" ? args.price_paise : undefined;
  if (priceRupees == null && pricePaise == null) {
    return {
      ok: false,
      content: JSON.stringify({ error: "price_rupees or price_paise is required" }),
      summary: "Missing price",
    };
  }
  const nextPaise =
    pricePaise != null ? Math.round(pricePaise) : Math.round(Number(priceRupees) * 100);
  const currentPaise = Math.round(Number(product.price_paise ?? 0));
  if (nextPaise === currentPaise) {
    return {
      ok: false,
      content: JSON.stringify({ error: "Price is already that value", sku, price_paise: currentPaise }),
      summary: `${sku} already at ${formatPaise(currentPaise)}`,
      session_patch: { last_sku: String(product.sku) },
    };
  }
  const summary = `Set ${product.sku} price ${formatPaise(currentPaise)} → ${formatPaise(nextPaise)}`;
  const pending = makePending("update_sku_price", summary, {
    sku: String(product.sku),
    price_paise: nextPaise,
  });
  return {
    ok: true,
    content: JSON.stringify({
      needs_confirmation: true,
      plan: pending,
      current_price_display: formatPaise(currentPaise),
      next_price_display: formatPaise(nextPaise),
    }),
    summary: `Awaiting confirm: ${summary}`,
    pending,
    session_patch: { last_sku: String(product.sku) },
  };
}

export async function listStockAlertsTool(shopId: string): Promise<OpsToolResult> {
  const analytics = await getOwnerAnalytics(shopId);
  const alerts = Array.isArray(analytics.stock_alerts) ? analytics.stock_alerts : [];
  const slim = alerts.map((row) => {
    const item = asRecord(row);
    return {
      sku: item.sku,
      name: item.name,
      on_hand: item.on_hand,
      days_cover_display: item.days_cover_display,
      reason: item.reason,
      suggested_qty: item.suggested_qty,
    };
  });
  return {
    ok: true,
    content: JSON.stringify({
      stock_alerts: slim,
      stock_alert_count: slim.length,
      tip: "Use live on_hand and suggested_qty when answering what's low or reorder phrasing.",
    }),
    summary:
      slim.length === 0
        ? "No stock alerts"
        : `${slim.length} stock alert${slim.length === 1 ? "" : "s"}`,
  };
}

export async function dailySalesTool(shopId: string): Promise<OpsToolResult> {
  const analytics = await getOwnerAnalytics(shopId);
  const daily = asRecord(analytics.daily);
  const sales = asRecord(analytics.sales);
  return {
    ok: true,
    content: JSON.stringify({ daily, sales_7d: sales }),
    summary:
      typeof daily.day === "string"
        ? `Daily sales ${daily.day}: ${Number(daily.units_sold ?? 0)} units`
        : "Loaded daily sales",
  };
}

export async function listRecentOrdersTool(shopId: string): Promise<OpsToolResult> {
  const orders = await listOrders(shopId);
  const slim = orders.slice(0, 12).map((row) => ({
    id: row.id,
    status: row.status,
    customer_name: row.customer_name,
    total_display: row.total_display,
    line_count: row.line_count,
    raw_text: typeof row.raw_text === "string" ? String(row.raw_text).slice(0, 120) : "",
    created_at: row.created_at,
  }));
  return {
    ok: true,
    content: JSON.stringify({ orders: slim }),
    summary: `Listed ${slim.length} recent order${slim.length === 1 ? "" : "s"}`,
  };
}

export async function draftVendorEmailTool(
  shopId: string,
  args: Record<string, unknown>,
  session: OwnerSessionMemory,
): Promise<OpsToolResult> {
  const sku = await resolveSku(shopId, args.sku, session);
  const product = await getProductBySku(shopId, sku);
  const supplierId =
    typeof args.supplier_id === "string" && args.supplier_id.trim()
      ? args.supplier_id.trim()
      : typeof product.supplier_id === "string"
        ? product.supplier_id
        : undefined;
  const vendorName =
    typeof args.vendor_name === "string" && args.vendor_name.trim()
      ? args.vendor_name.trim()
      : undefined;
  const vendor = await resolveVendor(shopId, supplierId, vendorName, session);

  const analytics = await getOwnerAnalytics(shopId);
  const alerts = Array.isArray(analytics.stock_alerts) ? analytics.stock_alerts : [];
  const alert = alerts.find((row) => {
    const item = asRecord(row);
    return typeof item.sku === "string" && item.sku.toUpperCase() === sku.toUpperCase();
  });
  const suggestedFromAlert =
    alert && typeof asRecord(alert).suggested_qty === "number"
      ? Number(asRecord(alert).suggested_qty)
      : 0;
  const qty =
    typeof args.qty === "number" && Number.isFinite(args.qty) && args.qty > 0
      ? Math.round(Number(args.qty))
      : suggestedFromAlert > 0
        ? Math.round(suggestedFromAlert)
        : 1;

  const shopRows = await getPool().query(`SELECT name FROM shops WHERE id = $1`, [shopId]);
  const shopName = String(shopRows.rows[0]?.name ?? "BaatKhata shop");
  const pricePaise = Math.round(Number(product.price_paise ?? 0));
  const lineCost = Math.round(qty * pricePaise);
  const draftId =
    typeof args.reorder_id === "string" && UUID_RE.test(args.reorder_id)
      ? args.reorder_id
      : `draft-${sku}`;
  const po = {
    shopName,
    vendorName: vendor.name,
    sku: String(product.sku),
    productName: String(product.name),
    qty,
    unit: String(product.unit ?? ""),
    lineCostDisplay: formatPaise(lineCost),
    reorderId: draftId,
  };
  const subject = formatVendorPoSubject(po);
  const body = formatVendorPoMessage(po);
  const wantSend = args.send === true || args.send === "true";

  const sessionPatch: Partial<OwnerSessionMemory> = {
    last_sku: String(product.sku),
    last_vendor_id: vendor.id,
    last_vendor_name: vendor.name,
  };

  if (!wantSend) {
    return {
      ok: true,
      content: JSON.stringify({
        draft: {
          to: vendor.email,
          subject,
          body,
          sku: product.sku,
          qty,
          vendor_id: vendor.id,
          vendor_name: vendor.name,
        },
        mail_configured: mailEnv().outboundReady === true,
        tip: "Show the draft to the owner. Call again with send=true only after they ask to send; that still needs confirm-then-act.",
      }),
      summary: `Drafted vendor email for ${product.sku} × ${qty}`,
      session_patch: sessionPatch,
    };
  }

  const summary = `Send vendor email for ${product.sku} × ${qty} to ${vendor.name}${
    vendor.email ? ` <${vendor.email}>` : ""
  }`;
  const pending = makePending("send_vendor_email", summary, {
    sku: String(product.sku),
    qty,
    supplier_id: vendor.id,
    vendor_name: vendor.name,
    email: vendor.email,
    subject,
    body,
    reorder_id: typeof args.reorder_id === "string" ? args.reorder_id : null,
  });
  return {
    ok: true,
    content: JSON.stringify({
      needs_confirmation: true,
      plan: pending,
      draft: { to: vendor.email, subject, body, sku: product.sku, qty },
    }),
    summary: `Awaiting confirm: ${summary}`,
    pending,
    session_patch: sessionPatch,
  };
}

export async function executeConfirmedAction(
  shopId: string,
  action: PendingOwnerAction,
): Promise<OpsToolResult> {
  switch (action.tool) {
    case "adjust_stock": {
      const sku = typeof action.args.sku === "string" ? action.args.sku : "";
      const onHand = typeof action.args.on_hand === "number" ? action.args.on_hand : NaN;
      if (!sku || !Number.isFinite(onHand) || onHand < 0) {
        return {
          ok: false,
          content: JSON.stringify({ error: "Invalid adjust_stock plan" }),
          summary: "Invalid stock plan",
        };
      }
      const before = await getProductBySku(shopId, sku);
      const previous = Number(before.on_hand ?? 0);
      const product = await updateProduct(
        shopId,
        sku,
        { on_hand: onHand },
        { source: "owner_ai_ops" },
      );
      const delta = Number(product.on_hand ?? 0) - previous;
      const signed = delta > 0 ? `+${delta}` : String(delta);
      const line =
        delta === 0
          ? `Adjusted ${product.sku} (unchanged)`
          : `Adjusted ${product.sku} ${signed} → ${product.on_hand}`;
      return {
        ok: true,
        content: JSON.stringify({ updated: product, delta }),
        summary: line,
        activity_line: line,
        session_patch: { last_sku: String(product.sku) },
      };
    }
    case "restock_sku": {
      const sku = typeof action.args.sku === "string" ? action.args.sku : "";
      if (!sku) {
        return {
          ok: false,
          content: JSON.stringify({ error: "Invalid restock plan" }),
          summary: "Invalid restock plan",
        };
      }
      const result = await restockSku(shopId, sku);
      const reorder = asRecord(result.reorder);
      const qty =
        typeof reorder.suggested_qty === "number"
          ? Number(reorder.suggested_qty)
          : typeof action.args.suggested_qty === "number"
            ? Number(action.args.suggested_qty)
            : null;
      const reorderId = typeof reorder.id === "string" ? reorder.id : null;
      const vendor_notify = reorderId
        ? await notifyVendorForReorder(reorderId, { requireSend: false })
        : { ok: true, sent: false, skipped: true, channel: "none", error: null, message: null };
      const signed = qty != null && qty > 0 ? `+${qty}` : "PO";
      const line = `Restocked ${sku} ${signed}`;
      return {
        ok: true,
        content: JSON.stringify({ ...result, vendor_notify }),
        summary: line,
        activity_line: line,
        session_patch: { last_sku: sku },
      };
    }
    case "update_sku_price": {
      const sku = typeof action.args.sku === "string" ? action.args.sku : "";
      const pricePaise =
        typeof action.args.price_paise === "number" ? Number(action.args.price_paise) : NaN;
      if (!sku || !Number.isFinite(pricePaise) || pricePaise < 0) {
        return {
          ok: false,
          content: JSON.stringify({ error: "Invalid price plan" }),
          summary: "Invalid price plan",
        };
      }
      const product = await updateProduct(
        shopId,
        sku,
        { price_paise: Math.round(pricePaise) },
        { source: "owner_ai_ops" },
      );
      const line = `Priced ${product.sku} → ${product.price_display}`;
      return {
        ok: true,
        content: JSON.stringify({ updated: product }),
        summary: line,
        activity_line: line,
        session_patch: { last_sku: String(product.sku) },
      };
    }
    case "send_vendor_email": {
      const sku = typeof action.args.sku === "string" ? action.args.sku : "";
      const subject = typeof action.args.subject === "string" ? action.args.subject : "";
      const body = typeof action.args.body === "string" ? action.args.body : "";
      const email = typeof action.args.email === "string" ? action.args.email : "";
      const reorderId =
        typeof action.args.reorder_id === "string" && UUID_RE.test(action.args.reorder_id)
          ? action.args.reorder_id
          : null;
      if (reorderId) {
        const notified = await notifyVendorForReorder(reorderId, { requireSend: true });
        const line = `Sent vendor PO for ${sku || "SKU"}`;
        return {
          ok: notified.sent === true,
          content: JSON.stringify({ vendor_notify: notified }),
          summary: notified.sent ? line : notified.error || "Vendor send failed",
          activity_line: notified.sent ? line : null,
          session_patch: {
            last_sku: sku || null,
            last_vendor_id:
              typeof action.args.supplier_id === "string" ? action.args.supplier_id : null,
            last_vendor_name:
              typeof action.args.vendor_name === "string" ? action.args.vendor_name : null,
          },
        };
      }
      if (!email || !subject || !body) {
        return {
          ok: false,
          content: JSON.stringify({ error: "Vendor email draft is incomplete" }),
          summary: "Incomplete vendor email",
        };
      }
      try {
        const sent = await sendVendorEmail({ to: email, subject, text: body });
        const mail = mailEnv();
        await getPool().query(
          `INSERT INTO action_log (shop_id, actor, action, detail) VALUES ($1, 'owner', 'vendor_email_sent', $2::jsonb)`,
          [
            shopId,
            JSON.stringify({
              sku,
              email,
              subject,
              sent: true,
              provider: mail.resend ? "resend" : mail.sendgrid ? "sendgrid" : "email",
              message_id: sent.id,
              source: "owner_ai_ops",
            }),
          ],
        );
        const line = `Sent vendor email for ${sku}`;
        return {
          ok: true,
          content: JSON.stringify({ sent: true, message_id: sent.id, to: email, subject }),
          summary: line,
          activity_line: line,
          session_patch: {
            last_sku: sku || null,
            last_vendor_id:
              typeof action.args.supplier_id === "string" ? action.args.supplier_id : null,
            last_vendor_name:
              typeof action.args.vendor_name === "string" ? action.args.vendor_name : null,
          },
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : "Vendor email failed";
        const soft = /MAIL_FROM|RESEND|SENDGRID|not configured/i.test(message);
        await getPool().query(
          `INSERT INTO action_log (shop_id, actor, action, detail) VALUES ($1, 'owner', $2, $3::jsonb)`,
          [
            shopId,
            soft ? "vendor_email_skipped" : "vendor_email_failed",
            JSON.stringify({
              sku,
              email,
              subject,
              sent: false,
              reason: soft ? "not_configured" : "provider_error",
              detail: message,
              source: "owner_ai_ops",
            }),
          ],
        );
        return {
          ok: false,
          content: JSON.stringify({ error: message, skipped: soft }),
          summary: message,
          session_patch: {
            last_sku: sku || null,
            last_vendor_id:
              typeof action.args.supplier_id === "string" ? action.args.supplier_id : null,
            last_vendor_name:
              typeof action.args.vendor_name === "string" ? action.args.vendor_name : null,
          },
        };
      }
    }
    default:
      return {
        ok: false,
        content: JSON.stringify({ error: "Unknown pending action" }),
        summary: "Unknown pending action",
      };
  }
}

export function activityLineForTool(name: string, ok: boolean, summary: string): string | null {
  if (!ok || !summary.trim()) return null;
  if (summary.startsWith("Awaiting confirm:")) return null;
  if (
    name === "adjust_stock" ||
    name === "restock_sku" ||
    name === "update_sku" ||
    name === "create_sku" ||
    name === "draft_vendor_email" ||
    name === "link_vendor_sku" ||
    name === "bulk_import_skus" ||
    name === "bulk_retire_skus" ||
    name === "bulk_update_aliases" ||
    name === "bulk_set_substitute_groups" ||
    name === "undo_last_change" ||
    name === "confirm_pending_action"
  ) {
    return summary.trim();
  }
  return null;
}

export function sessionPromptBlock(session: OwnerSessionMemory): string {
  const parts: string[] = [];
  if (session.last_sku) parts.push(`last SKU: ${session.last_sku}`);
  if (session.last_vendor_name) {
    parts.push(
      `last vendor: ${session.last_vendor_name}${
        session.last_vendor_id ? ` (${session.last_vendor_id})` : ""
      }`,
    );
  }
  if (parts.length === 0) {
    return "Session memory: none yet. After the owner names a SKU or vendor, remember it for short follow-ups like \"make it 50\".";
  }
  return `Session memory (scoped to this chat): ${parts.join("; ")}. When the owner says "make it 50" or "restock it" without a SKU, use the last SKU.`;
}
