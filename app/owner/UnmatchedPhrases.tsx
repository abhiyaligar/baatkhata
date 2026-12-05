"use client";

import { useCallback, useEffect, useState } from "react";
import { DEFAULT_PAGE_SIZE } from "../../lib/pagination";
import { pageFromServer } from "../../lib/table-view";
import { Pager } from "./table-view";

type Phrase = { phrase: string; count: number; last_seen: string; kind: "no_match" | "ask" };
type Sku = { sku: string; name: string };

const SKU_LOOKUP_LIMIT = 10;

async function readJson(res: Response): Promise<Record<string, unknown>> {
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(typeof data.error === "string" ? data.error : `Request failed (${res.status})`);
  return data;
}

/** Searchable SKU lookup. Fetches at most one small page per search, never the whole catalogue. */
function SkuPicker({
  shopId,
  label,
  value,
  onChange,
}: {
  shopId: string | null;
  label: string;
  value: string;
  onChange: (sku: string) => void;
}) {
  const [term, setTerm] = useState("");
  const [options, setOptions] = useState<Sku[]>([]);
  const [more, setMore] = useState(0);
  const [active, setActive] = useState(false);

  useEffect(() => {
    if (!shopId || !active) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const data = await readJson(
            await fetch(
              `/api/products?shop_id=${encodeURIComponent(shopId)}&q=${encodeURIComponent(term)}&limit=${SKU_LOOKUP_LIMIT}&offset=0`,
              { cache: "no-store", signal: controller.signal },
            ),
          );
          const list = Array.isArray(data.products) ? (data.products as Array<Record<string, unknown>>) : [];
          setOptions(list.map((row) => ({ sku: String(row.sku), name: String(row.name) })));
          setMore(Math.max(0, (typeof data.total === "number" ? data.total : list.length) - list.length));
        } catch {
          /* aborted or failed lookup: keep the previous options */
        }
      })();
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [shopId, term, active]);

  return (
    <span style={{ display: "inline-flex", gap: "0.35rem", alignItems: "center" }} onFocusCapture={() => setActive(true)}>
      <input
        type="search"
        aria-label={`Search items for ${label}`}
        placeholder="Search item"
        value={term}
        onChange={(event) => setTerm(event.target.value)}
      />
      <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">Choose item</option>
        {value && !options.some((option) => option.sku === value) ? <option value={value}>{value}</option> : null}
        {options.map((sku) => (
          <option key={sku.sku} value={sku.sku}>
            {sku.name} ({sku.sku})
          </option>
        ))}
      </select>
      {more > 0 ? <span className="hint">{more} more, type to narrow</span> : null}
    </span>
  );
}

/** Phrases customers used that the shop could not match. Pick a SKU to save the phrase as its alias. */
export function UnmatchedPhrases({ shopId }: { shopId: string | null }) {
  const [phrases, setPhrases] = useState<Phrase[]>([]);
  const [total, setTotal] = useState(0);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [offset, setOffset] = useState(0);
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [savingKey, setSavingKey] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!shopId) return;
    try {
      const data = await readJson(
        await fetch(
          `/api/owner/unmatched?shop_id=${encodeURIComponent(shopId)}&limit=${pageSize}&offset=${offset}`,
          { cache: "no-store" },
        ),
      );
      const count = typeof data.total === "number" ? data.total : 0;
      if (offset > 0 && offset >= count) {
        setOffset(Math.max(0, (Math.ceil(count / pageSize) - 1) * pageSize));
        return;
      }
      setPhrases(Array.isArray(data.phrases) ? (data.phrases as Phrase[]) : []);
      setTotal(count);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Could not load phrases.");
    }
  }, [shopId, pageSize, offset]);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(phrase: string) {
    const sku = choice[phrase];
    if (!shopId || !sku) return;
    setSavingKey(phrase);
    setMessage(null);
    try {
      await readJson(
        await fetch("/api/owner/match-corrections", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ shop_id: shopId, sku, phrase }),
        }),
      );
      setMessage(`Saved "${phrase}" as an alias of ${sku}.`);
      await load();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Could not save.");
    } finally {
      setSavingKey(null);
    }
  }

  return (
    <article className="od-card" aria-labelledby="unmatched-heading">
      <header className="od-card-head">
        <div className="od-card-head-copy">
          <h2 id="unmatched-heading" style={{ margin: 0, fontSize: "1.15rem" }}>
            Phrases we could not match
          </h2>
          <p className="hint" style={{ margin: "0.25rem 0 0" }}>
            Last 30 days. Pick the right item and the shop learns the phrase.
          </p>
        </div>
      </header>
      {message ? <p className="hint" role="status">{message}</p> : null}
      {phrases.length === 0 ? (
        <p className="hint">Nothing unmatched. Every phrase found an item.</p>
      ) : (
        <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: "0.5rem" }}>
          {phrases.map((row) => (
            <li key={row.phrase} style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", alignItems: "center" }}>
              <strong>{row.phrase}</strong>
              <span className="hint">
                x{row.count} · {row.kind === "no_match" ? "no match" : "had to ask"}
              </span>
              <SkuPicker
                shopId={shopId}
                label={`Item for ${row.phrase}`}
                value={choice[row.phrase] ?? ""}
                onChange={(sku) => setChoice((prev) => ({ ...prev, [row.phrase]: sku }))}
              />
              <button
                type="button"
                className="bk-btn"
                disabled={!choice[row.phrase] || savingKey === row.phrase}
                onClick={() => void save(row.phrase)}
              >
                Save alias
              </button>
            </li>
          ))}
        </ul>
      )}
      <Pager
        page={pageFromServer(total, pageSize, offset, phrases.length)}
        onPage={(next) => setOffset((next - 1) * pageSize)}
        pageSize={pageSize}
        onPageSize={(size) => {
          setPageSize(size);
          setOffset(0);
        }}
        label="Unmatched phrase pages"
      />
    </article>
  );
}
