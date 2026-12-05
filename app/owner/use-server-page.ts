"use client";

import { useCallback, useEffect, useState } from "react";
import { DEFAULT_PAGE_SIZE } from "../../lib/pagination";
import { pageFromServer, type Page } from "../../lib/table-view";

type Options<T> = {
  /** Paged endpoint, e.g. "/api/customers". Called with shop_id, limit, offset, q and `params`. */
  url: string;
  shopId: string | null | undefined;
  /** Response field holding the rows, e.g. "customers". */
  listKey: string;
  map: (raw: Record<string, unknown>) => T;
  /** Search text. Debounced here, and a new search returns to page 1. */
  query?: string;
  /** Extra query params (sort, dir, status, ...). A change returns to page 1. */
  params?: Record<string, string>;
  initialPageSize?: number;
  /** Bump to refetch (for example after the desk reloads). */
  refreshKey?: number;
};

/** One server-paged list: fetches only the visible page and reports the exact total. */
export function useServerPage<T>({
  url,
  shopId,
  listKey,
  map,
  query = "",
  params,
  initialPageSize = DEFAULT_PAGE_SIZE,
  refreshKey = 0,
}: Options<T>) {
  const [debounced, setDebounced] = useState(query);
  const [pageSize, setPageSizeState] = useState(initialPageSize);
  const [state, setState] = useState({ offset: 0, key: "" });
  const [rows, setRows] = useState<T[]>([]);
  const [total, setTotal] = useState(0);
  const [body, setBody] = useState<Record<string, unknown>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query), 300);
    return () => clearTimeout(timer);
  }, [query]);

  const paramsKey = JSON.stringify(params ?? {});
  const filterKey = `${debounced}|${paramsKey}|${pageSize}`;
  const offset = state.key === filterKey ? state.offset : 0;
  const setOffset = (next: number) => setState({ offset: next, key: filterKey });

  useEffect(() => {
    if (!shopId) return;
    const controller = new AbortController();
    const search = new URLSearchParams({
      shop_id: shopId,
      limit: String(pageSize),
      offset: String(offset),
      ...(JSON.parse(paramsKey) as Record<string, string>),
    });
    if (debounced.trim()) search.set("q", debounced.trim());
    setLoading(true);
    void (async () => {
      try {
        const res = await fetch(`${url}?${search.toString()}`, { cache: "no-store", signal: controller.signal });
        const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        if (!res.ok) throw new Error(typeof data.error === "string" ? data.error : `Request failed (${res.status})`);
        const count = typeof data.total === "number" ? data.total : 0;
        if (offset > 0 && offset >= count) {
          // The last page emptied (rows archived or merged): step back to the new last page.
          setState({ offset: Math.max(0, (Math.ceil(count / pageSize) - 1) * pageSize), key: filterKey });
          return;
        }
        const list = Array.isArray(data[listKey]) ? (data[listKey] as Array<Record<string, unknown>>) : [];
        setRows(list.map(map));
        setTotal(count);
        setBody(data);
        setError(null);
      } catch (err) {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Could not load this list.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
    // map and listKey are stable per call site.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shopId, url, pageSize, offset, debounced, paramsKey, refreshKey, nonce, filterKey]);

  const page: Page<never> = pageFromServer(total, pageSize, offset, rows.length);
  return {
    rows,
    total,
    body,
    loading,
    error,
    page,
    pageSize,
    setPage: (next: number) => setOffset((next - 1) * pageSize),
    setPageSize: (size: number) => setPageSizeState(size),
    reload: useCallback(() => setNonce((n) => n + 1), []),
  };
}
