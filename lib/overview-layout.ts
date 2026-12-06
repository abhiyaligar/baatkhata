import { getPool } from "./db";
import { HttpError } from "./http-error";
import { resolveLayout, sanitizeLayout, type OverviewCardId } from "./overview-cards";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertShop(shopId: string): void {
  if (!UUID_RE.test(shopId)) throw new HttpError(400, "shop_id must be a uuid");
}

/** Saved layout for the shop, or the default when none is saved. Unknown ids in storage are ignored. */
export async function getOverviewLayout(shopId: string): Promise<OverviewCardId[]> {
  assertShop(shopId);
  const result = await getPool().query(`SELECT overview_layout FROM shops WHERE id = $1`, [shopId]);
  if (result.rows.length === 0) throw new HttpError(404, "Shop not found");
  return resolveLayout(result.rows[0]?.overview_layout);
}

export async function saveOverviewLayout(shopId: string, cards: unknown): Promise<OverviewCardId[]> {
  assertShop(shopId);
  const clean = sanitizeLayout(cards);
  if (!clean) throw new HttpError(400, "cards must be a list of card ids");
  const result = await getPool().query(`UPDATE shops SET overview_layout = $2::jsonb WHERE id = $1`, [shopId, JSON.stringify(clean)]);
  if (!result.rowCount) throw new HttpError(404, "Shop not found");
  return clean;
}

export async function resetOverviewLayout(shopId: string): Promise<OverviewCardId[]> {
  assertShop(shopId);
  const result = await getPool().query(`UPDATE shops SET overview_layout = NULL WHERE id = $1`, [shopId]);
  if (!result.rowCount) throw new HttpError(404, "Shop not found");
  return resolveLayout(null);
}
