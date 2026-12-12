/**
 * Client-side parse of the owner AI session memory returned by the server.
 * Keeps every field the server round-trips (last_*, pick_skus, order_ids, stock_pick) so the next
 * turn can resolve "approve order 1 and 3" or a bare "2". The server re-validates on every request.
 */
export type ClientOwnerSession = {
  last_sku: string | null;
  last_vendor_id: string | null;
  last_vendor_name: string | null;
  pick_skus?: string[];
  order_ids?: string[];
  stock_pick?: { delta: number; rest: Array<{ sku: string; delta: number }> };
};

export function emptyClientSession(): ClientOwnerSession {
  return { last_sku: null, last_vendor_id: null, last_vendor_name: null };
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function strings(value: unknown, max: number): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((v) => (typeof v === "string" && v.trim() ? [v.trim()] : [])).slice(0, max);
}

export function parseClientSession(raw: unknown): ClientOwnerSession | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const item = raw as Record<string, unknown>;
  const out: ClientOwnerSession = {
    last_sku: text(item.last_sku),
    last_vendor_id: text(item.last_vendor_id),
    last_vendor_name: text(item.last_vendor_name),
  };
  const pick = strings(item.pick_skus, 30);
  if (pick.length > 0) out.pick_skus = pick;
  const orders = strings(item.order_ids, 100);
  if (orders.length > 0) out.order_ids = orders;
  const stock = item.stock_pick;
  if (stock && typeof stock === "object" && !Array.isArray(stock)) {
    const row = stock as Record<string, unknown>;
    if (typeof row.delta === "number" && Number.isFinite(row.delta) && row.delta !== 0) {
      const rest = (Array.isArray(row.rest) ? row.rest : []).flatMap((r) => {
        const e = r as Record<string, unknown> | null;
        const sku = e ? text(e.sku) : null;
        return sku && typeof e?.delta === "number" && Number.isFinite(e.delta) ? [{ sku, delta: e.delta }] : [];
      });
      out.stock_pick = { delta: row.delta, rest: rest.slice(0, 30) };
    }
  }
  return out;
}
