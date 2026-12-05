/** Pure sorting, filtering and paging helpers for owner tables. */

export type SortDir = "asc" | "desc";
export type SortState = { key: string; dir: SortDir } | null;

export function nextSort(current: SortState, key: string): SortState {
  if (!current || current.key !== key) return { key, dir: "asc" };
  if (current.dir === "asc") return { key, dir: "desc" };
  return null;
}

function compareValues(a: string | number | null | undefined, b: string | number | null | undefined): number {
  const aEmpty = a === null || a === undefined || a === "";
  const bEmpty = b === null || b === undefined || b === "";
  if (aEmpty && bEmpty) return 0;
  if (aEmpty) return 1;
  if (bEmpty) return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
}

/** Stable sort. Empty values always go last, regardless of direction. */
export function sortRows<T>(
  rows: readonly T[],
  sort: SortState,
  getValue: (row: T, key: string) => string | number | null | undefined,
): T[] {
  if (!sort) return [...rows];
  const sign = sort.dir === "asc" ? 1 : -1;
  return rows
    .map((row, index) => ({ row, index }))
    .sort((left, right) => {
      const a = getValue(left.row, sort.key);
      const b = getValue(right.row, sort.key);
      const aEmpty = a === null || a === undefined || a === "";
      const bEmpty = b === null || b === undefined || b === "";
      if (aEmpty !== bEmpty) return aEmpty ? 1 : -1;
      const diff = compareValues(a, b) * sign;
      return diff !== 0 ? diff : left.index - right.index;
    })
    .map((item) => item.row);
}

export function filterRows<T>(rows: readonly T[], query: string, haystack: (row: T) => string): T[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...rows];
  return rows.filter((row) => haystack(row).toLowerCase().includes(needle));
}

export type Page<T> = { rows: T[]; page: number; pageCount: number; total: number; from: number; to: number };

/** 1-based page, clamped into range. */
export function paginate<T>(rows: readonly T[], page: number, pageSize: number): Page<T> {
  const size = Math.max(1, Math.floor(pageSize) || 1);
  const total = rows.length;
  const pageCount = Math.max(1, Math.ceil(total / size));
  const current = Math.min(pageCount, Math.max(1, Math.floor(page) || 1));
  const start = (current - 1) * size;
  const slice = rows.slice(start, start + size);
  return {
    rows: slice,
    page: current,
    pageCount,
    total,
    from: total === 0 ? 0 : start + 1,
    to: start + slice.length,
  };
}

/** Page descriptor for a server-paged list (limit/offset + total from the API). */
export function pageFromServer(total: number, limit: number, offset: number, shown: number): Page<never> {
  const size = Math.max(1, Math.floor(limit) || 1);
  const safeTotal = Math.max(0, Math.floor(total) || 0);
  const start = Math.max(0, Math.floor(offset) || 0);
  const pageCount = Math.max(1, Math.ceil(safeTotal / size));
  return {
    rows: [],
    page: Math.min(pageCount, Math.floor(start / size) + 1),
    pageCount,
    total: safeTotal,
    from: safeTotal === 0 || shown === 0 ? 0 : start + 1,
    to: start + shown,
  };
}
