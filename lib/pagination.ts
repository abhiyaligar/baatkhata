/** Shared limit/offset parsing for list endpoints. Response shape: { items, total, limit, offset }. */

export const PAGE_SIZES = [10, 25, 50, 100] as const;
export const DEFAULT_PAGE_SIZE = 25;
export const MAX_PAGE_SIZE = 100;

export type PageParams = { limit: number; offset: number };
export type PageResult<T> = { items: T[]; total: number; limit: number; offset: number };

type ParseOptions = { defaultLimit?: number; maxLimit?: number };

function wholeNumber(raw: string | null): number | null {
  if (raw === null || !/^\s*\d+\s*$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : null;
}

/** Clamp limit into 1..maxLimit (bad input falls back to defaultLimit) and offset to >= 0. */
export function parsePageParams(searchParams: URLSearchParams, options: ParseOptions = {}): PageParams {
  const maxLimit = Math.max(1, options.maxLimit ?? MAX_PAGE_SIZE);
  const defaultLimit = Math.min(maxLimit, Math.max(1, options.defaultLimit ?? DEFAULT_PAGE_SIZE));
  const limit = wholeNumber(searchParams.get("limit"));
  const offset = wholeNumber(searchParams.get("offset"));
  return {
    limit: limit === null ? defaultLimit : Math.min(maxLimit, Math.max(1, limit)),
    offset: offset ?? 0,
  };
}

/** True when the caller asked for a page, so legacy callers without params keep the old response. */
export function wantsPage(searchParams: URLSearchParams): boolean {
  return searchParams.has("limit") || searchParams.has("offset");
}

export function pageResult<T>(items: T[], total: number, page: PageParams): PageResult<T> {
  return { items, total, limit: page.limit, offset: page.offset };
}

/** Escape LIKE wildcards so a search term is matched literally. */
export function likePattern(term: string): string {
  return `%${term.trim().replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
}
