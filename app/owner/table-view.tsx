"use client";

import { useMemo, useState, type ReactNode } from "react";
import { nextSort, paginate, sortRows, type Page, type SortState } from "../../lib/table-view";

/** Sort and page state for an owner table. Row filtering stays with each panel's search box. */
export function useTableView<T>(
  rows: readonly T[],
  getValue: (row: T, key: string) => string | number | null | undefined,
  pageSize = 10,
): { page: Page<T>; sort: SortState; toggleSort: (key: string) => void; setPage: (page: number) => void } {
  const [sort, setSort] = useState<SortState>(null);
  const [pageNo, setPageNo] = useState(1);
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

export function Pager<T>({ page, onPage }: { page: Page<T>; onPage: (page: number) => void }): ReactNode {
  if (page.total <= 0 || page.pageCount <= 1) return null;
  return (
    <nav className="od-pager" aria-label="Table pages">
      <span>
        {page.from}-{page.to} of {page.total}
      </span>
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
    </nav>
  );
}
