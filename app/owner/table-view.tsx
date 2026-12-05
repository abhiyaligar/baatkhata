"use client";

import { useMemo, useState, type ReactNode } from "react";
import { DEFAULT_PAGE_SIZE, PAGE_SIZES } from "../../lib/pagination";
import { nextSort, paginate, sortRows, type Page, type SortState } from "../../lib/table-view";

/** Sort and page state for an owner table. Row filtering stays with each panel's search box. */
export function useTableView<T>(
  rows: readonly T[],
  getValue: (row: T, key: string) => string | number | null | undefined,
  initialPageSize = DEFAULT_PAGE_SIZE,
): {
  page: Page<T>;
  sort: SortState;
  toggleSort: (key: string) => void;
  setPage: (page: number) => void;
  pageSize: number;
  setPageSize: (size: number) => void;
} {
  const [sort, setSort] = useState<SortState>(null);
  const [pageNo, setPageNo] = useState(1);
  const [pageSize, setPageSizeState] = useState(initialPageSize);
  const sorted = useMemo(() => sortRows(rows, sort, getValue), [rows, sort, getValue]);
  const page = paginate(sorted, pageNo, pageSize);
  return {
    page,
    sort,
    toggleSort: (key) => {
      setSort((current) => nextSort(current, key));
      setPageNo(1);
    },
    setPage: setPageNo,
    pageSize,
    setPageSize: (size) => {
      setPageSizeState(size);
      setPageNo(1);
    },
  };
}

export function SortTh({
  label,
  sortKey,
  sort,
  onSort,
}: {
  label: string;
  sortKey: string;
  sort: SortState;
  onSort: (key: string) => void;
}) {
  const active = sort?.key === sortKey ? sort.dir : null;
  return (
    <th scope="col" aria-sort={active === "asc" ? "ascending" : active === "desc" ? "descending" : "none"}>
      <button type="button" className="od-sort-btn" onClick={() => onSort(sortKey)}>
        {label}
        <span aria-hidden="true">{active === "asc" ? " ▲" : active === "desc" ? " ▼" : ""}</span>
      </button>
    </th>
  );
}

export function Pager<T>({
  page,
  onPage,
  pageSize,
  onPageSize,
  label = "Table pages",
}: {
  page: Page<T>;
  onPage: (page: number) => void;
  /** Pass both to show the page-size selector. */
  pageSize?: number;
  onPageSize?: (size: number) => void;
  label?: string;
}): ReactNode {
  if (page.total <= 0) return null;
  const showSize = pageSize !== undefined && onPageSize !== undefined && page.total > PAGE_SIZES[0];
  if (page.pageCount <= 1 && !showSize) return null;
  return (
    <nav className="od-pager" aria-label={label}>
      <span>
        {page.from}-{page.to} of {page.total}
      </span>
      {showSize ? (
        <label>
          <span className="hint">Per page </span>
          <select value={pageSize} onChange={(event) => onPageSize(Number(event.target.value))}>
            {[...new Set([...PAGE_SIZES, pageSize])]
              .sort((a, b) => a - b)
              .map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
          </select>
        </label>
      ) : null}
      <button type="button" className="od-row-btn" disabled={page.page <= 1} onClick={() => onPage(1)}>
        First
      </button>
      <button type="button" className="od-row-btn" disabled={page.page <= 1} onClick={() => onPage(page.page - 1)}>
        Previous
      </button>
      <button
        type="button"
        className="od-row-btn"
        disabled={page.page >= page.pageCount}
        onClick={() => onPage(page.page + 1)}
      >
        Next
      </button>
      <button
        type="button"
        className="od-row-btn"
        disabled={page.page >= page.pageCount}
        onClick={() => onPage(page.pageCount)}
      >
        Last
      </button>
    </nav>
  );
}
