"use client";

import { useCallback, useEffect, useState } from "react";

type Phrase = { phrase: string; count: number; last_seen: string; kind: "no_match" | "ask" };
type Sku = { sku: string; name: string };

async function readJson(res: Response): Promise<Record<string, unknown>> {
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(typeof data.error === "string" ? data.error : `Request failed (${res.status})`);
  return data;
}

/** Phrases customers used that the shop could not match. Pick a SKU to save the phrase as its alias. */
export function UnmatchedPhrases({ shopId }: { shopId: string | null }) {
  const [phrases, setPhrases] = useState<Phrase[]>([]);
  const [skus, setSkus] = useState<Sku[]>([]);
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [savingKey, setSavingKey] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!shopId) return;
    try {
      const [unmatched, products] = await Promise.all([
        readJson(await fetch(`/api/owner/unmatched?shop_id=${encodeURIComponent(shopId)}`, { cache: "no-store" })),
        readJson(await fetch(`/api/products?shop_id=${encodeURIComponent(shopId)}`, { cache: "no-store" })),
      ]);
      setPhrases(Array.isArray(unmatched.phrases) ? (unmatched.phrases as Phrase[]) : []);
      const list = Array.isArray(products.products) ? (products.products as Array<Record<string, unknown>>) : [];
      setSkus(list.map((row) => ({ sku: String(row.sku), name: String(row.name) })));
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Could not load phrases.");
    }
  }, [shopId]);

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
              <select
                aria-label={`Item for ${row.phrase}`}
                value={choice[row.phrase] ?? ""}
                onChange={(event) => setChoice((prev) => ({ ...prev, [row.phrase]: event.target.value }))}
              >
                <option value="">Choose item</option>
                {skus.map((sku) => (
                  <option key={sku.sku} value={sku.sku}>
                    {sku.name} ({sku.sku})
                  </option>
                ))}
              </select>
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
    </article>
  );
}
