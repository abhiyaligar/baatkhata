"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { formatRupees, showValue } from "../components/OrderCard";
import { ReorderCard } from "../components/ReorderCard";
import { htmlLang } from "../../lib/languages";
import { OrdersDesk, type DeskOrder } from "./OrdersDesk";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

type Draft = {
  key: string;
  id: string | null;
  sku: string;
  explanation: string;
  confidence: unknown;
  suggestedQty: unknown;
  costPaise: unknown;
  status: string;
};

type OwnerMessage = {
  id: string;
  direction: string;
  body: string;
  blocked: boolean;
  language?: string;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function isAbort(err: unknown): boolean {
  return err instanceof Error && err.name === "AbortError";
}

async function readBody(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text.trim()) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function errorFrom(body: unknown, status: number): string {
  const record = asRecord(body);
  if (record && typeof record.error === "string" && record.error.trim()) return record.error;
  return `Request failed (${status})`;
}

function stringField(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function shopParts(body: unknown): Record<string, unknown>[] {
  const root = asRecord(body);
  if (!root) return [];
  const nested = asRecord(root.shop);
  return nested ? [nested, root] : [root];
}

function shopIdFrom(body: unknown): string | null {
  for (const source of shopParts(body)) {
    const id = stringField(source, "id") ?? stringField(source, "shop_id");
    if (id) return id;
  }
  return null;
}

function shopNameFrom(body: unknown): string | null {
  for (const source of shopParts(body)) {
    const name = stringField(source, "name");
    if (name) return name;
  }
  return null;
}

function ownerPhoneFrom(body: unknown): string | null {
  for (const source of shopParts(body)) {
    if (!Object.prototype.hasOwnProperty.call(source, "owner_phone")) continue;
    return stringField(source, "owner_phone");
  }
  return null;
}

function recordsFrom(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const record = asRecord(item);
    return record ? [record] : [];
  });
}

function listFrom(body: unknown, keys: string[]): Record<string, unknown>[] {
  if (Array.isArray(body)) return recordsFrom(body);
  const root = asRecord(body);
  if (!root) return [];
  for (const key of keys) {
    if (Array.isArray(root[key])) return recordsFrom(root[key]);
  }
  return [];
}

function productsFrom(body: unknown): Record<string, unknown>[] {
  const root = asRecord(body);
  if (!root) return [];
  if (Array.isArray(root.products)) return recordsFrom(root.products);
  const nested = asRecord(root.shop);
  if (nested && Array.isArray(nested.products)) return recordsFrom(nested.products);
  return [];
}

function isBlocked(value: unknown): boolean {
  return value === true || value === "true" || value === 1;
}

function mapMessage(raw: Record<string, unknown>, index: number): OwnerMessage {
  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : `message-${index}`,
    direction: typeof raw.direction === "string" ? raw.direction : "",
    body: typeof raw.body === "string" ? raw.body : "",
    blocked: isBlocked(raw.blocked),
    language: typeof raw.language === "string" ? raw.language : undefined,
  };
}

function draftId(raw: Record<string, unknown>): string | null {
  for (const key of ["id", "reorder_id"]) {
    const value = stringField(raw, key);
    if (value) return value;
  }
  return null;
}

function costPaise(raw: Record<string, unknown>): unknown {
  if ("line_cost_paise" in raw && raw.line_cost_paise != null && raw.line_cost_paise !== "") {
    return raw.line_cost_paise;
  }
  if ("cost_paise" in raw && raw.cost_paise != null && raw.cost_paise !== "") return raw.cost_paise;
  return null;
}

function mapDraft(raw: Record<string, unknown>, index: number): Draft {
  const id = draftId(raw);
  return {
    key: id ?? `draft-${index}`,
    id,
    sku: typeof raw.sku === "string" ? raw.sku : "",
    explanation: typeof raw.explanation === "string" ? raw.explanation : "",
    confidence: raw.confidence,
    suggestedQty: raw.suggested_qty,
    costPaise: costPaise(raw),
    status: typeof raw.status === "string" ? raw.status : "",
  };
}

function mapOrder(raw: Record<string, unknown>): DeskOrder {
  return {
    id: typeof raw.id === "string" ? raw.id : "",
    status: typeof raw.status === "string" ? raw.status : "",
    customerName: typeof raw.customer_name === "string" ? raw.customer_name : null,
    totalDisplay: typeof raw.total_display === "string" ? raw.total_display : "₹0.00",
    totalPaise: typeof raw.total_paise === "number" ? raw.total_paise : Number(raw.total_paise ?? 0),
    lineCount: typeof raw.line_count === "number" ? raw.line_count : Number(raw.line_count ?? 0),
    rawText: typeof raw.raw_text === "string" ? raw.raw_text : "",
    createdAt: typeof raw.created_at === "string" ? raw.created_at : "",
  };
}

function productKey(product: Record<string, unknown>, index: number): string {
  const id = typeof product.id === "string" && product.id ? product.id : "";
  const sku = typeof product.sku === "string" && product.sku ? product.sku : "";
  return `${id || sku || "product"}-${index}`;
}

function whatsAppHref(phone: string, body: string): string | null {
  const digits = phone.replace(/\D/g, "");
  if (!digits) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(body)}`;
}

function Header({ shopName }: { shopName: string | null }) {
  return (
    <header className="topbar">
      <p className="brand">
        BaatKhata
        {shopName ? <span className="muted"> · {shopName}</span> : null}
      </p>
      <nav aria-label="Demo">
        <a href="/">Counter</a>
        <a href="/owner" aria-current="page">
          Owner
        </a>
      </nav>
    </header>
  );
}

export default function OwnerPage() {
  const [shopId, setShopId] = useState<string | null>(null);
  const [shopName, setShopName] = useState<string | null>(null);
  const [ownerPhone, setOwnerPhone] = useState<string | null>(null);
  const [products, setProducts] = useState<Record<string, unknown>[]>([]);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [messages, setMessages] = useState<OwnerMessage[]>([]);
  const [orders, setOrders] = useState<DeskOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // The switch starts off. Rupees stay in the form; paise go out on save.
  const [enabled, setEnabled] = useState(false);
  const [maxRupees, setMaxRupees] = useState("");
  const [minConfidence, setMinConfidence] = useState("");
  const lock = useRef(false);

  const load = useCallback(async (signal?: AbortSignal) => {
    const shopRes = await fetch("/api/shop", { cache: "no-store", signal });
    const shopBody = await readBody(shopRes);
    if (!shopRes.ok) throw new Error(errorFrom(shopBody, shopRes.status));
    const id = shopIdFrom(shopBody);
    if (!id) throw new Error("The shop response did not include a shop id.");

    const reorderParams = new URLSearchParams({ shop_id: id });
    const messageParams = new URLSearchParams({ shop_id: id, audience: "owner" });
    const [reorderRes, messageRes, orderRes] = await Promise.all([
      fetch(`/api/reorders?${reorderParams.toString()}`, { cache: "no-store", signal }),
      fetch(`/api/messages?${messageParams.toString()}`, { cache: "no-store", signal }),
      fetch(`/api/orders?${reorderParams.toString()}`, { cache: "no-store", signal }),
    ]);
    const reorderBody = await readBody(reorderRes);
    const messageBody = await readBody(messageRes);
    const orderBody = await readBody(orderRes);
    if (!reorderRes.ok) throw new Error(errorFrom(reorderBody, reorderRes.status));
    if (!messageRes.ok) throw new Error(errorFrom(messageBody, messageRes.status));
    if (!orderRes.ok) throw new Error(errorFrom(orderBody, orderRes.status));
    if (signal?.aborted) return;

    setShopId(id);
    setShopName(shopNameFrom(shopBody));
    setOwnerPhone(ownerPhoneFrom(shopBody));
    setProducts(productsFrom(shopBody));
    setDrafts(listFrom(reorderBody, ["drafts", "reorders"]).map(mapDraft));
    setMessages(listFrom(messageBody, ["messages"]).map(mapMessage));
    setOrders(listFrom(orderBody, ["orders"]).map(mapOrder));
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal)
      .catch((err: unknown) => {
        if (isAbort(err) || controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Could not load the owner page.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [load]);

  useEffect(() => {
    if (!shopId) return;
    const timer = window.setInterval(() => {
      load().catch(() => undefined);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [load, shopId]);

  async function checkShelf() {
    if (lock.current || !shopId) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/reorders/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ shop_id: shopId }),
      });
      const data = await readBody(res);
      if (!res.ok) throw new Error(errorFrom(data, res.status));
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not check the shelf.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function decide(id: string, action: "confirm" | "reject") {
    if (lock.current || !shopId) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/reorders/${encodeURIComponent(id)}/${action}`, {
        method: "POST",
        cache: "no-store",
      });
      const data = await readBody(res);
      if (!res.ok) throw new Error(errorFrom(data, res.status));
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update the draft.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function saveAutonomy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current || !shopId) return;
    const rupees = Number(maxRupees);
    const confidence = Number(minConfidence);
    if (maxRupees.trim() === "" || !Number.isFinite(rupees) || rupees < 0) {
      setNotice(null);
      setError("Enter a max amount in rupees.");
      return;
    }
    if (minConfidence.trim() === "" || !Number.isFinite(confidence) || confidence < 0) {
      setNotice(null);
      setError("Enter a minimum confidence.");
      return;
    }

    lock.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/autonomy", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          shop_id: shopId,
          enabled,
          supplier_id: null,
          max_paise: Math.round(rupees * 100),
          min_confidence: confidence,
        }),
      });
      const data = await readBody(res);
      if (!res.ok) throw new Error(errorFrom(data, res.status));
      setNotice("Saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save autonomy.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="page">
      <Header shopName={shopName} />
      <main className="stack">
        <h1>Owner</h1>
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        {notice ? <p className="notice">{notice}</p> : null}
        {loading ? (
          <p className="empty">Loading…</p>
        ) : shopId ? (
          <>
            <OrdersDesk orders={orders.filter((order) => order.id)} />
            <Tabs defaultValue="stock">
              <TabsList>
                <TabsTrigger value="stock">Stock</TabsTrigger>
                <TabsTrigger value="shelf">Shelf</TabsTrigger>
              </TabsList>
              <TabsContent value="stock">
            <section className="panel" aria-labelledby="stock-heading">
              <h2 id="stock-heading">Stock</h2>
              {products.length === 0 ? (
                <p className="empty">No products.</p>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th scope="col">Name</th>
                        <th scope="col">SKU</th>
                        <th scope="col">On hand</th>
                        <th scope="col">Price</th>
                        <th scope="col">Safety days</th>
                      </tr>
                    </thead>
                    <tbody>
                      {products.map((product, index) => (
                        <tr key={productKey(product, index)}>
                          <td>{showValue(product.name)}</td>
                          <td>{showValue(product.sku)}</td>
                          <td>{showValue(product.on_hand)}</td>
                          <td>{formatRupees(product.price_paise)}</td>
                          <td>{showValue(product.safety_days)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
              </TabsContent>
              <TabsContent value="shelf" className="grid gap-4">
            <section className="panel" aria-labelledby="drafts-heading" aria-busy={busy}>
              <div className="section-head">
                <h2 id="drafts-heading">Reorder drafts</h2>
                <button type="button" disabled={busy} onClick={() => void checkShelf()}>
                  Check shelf
                </button>
              </div>
              {drafts.length === 0 ? (
                <p className="empty">No reorder drafts.</p>
              ) : (
                <div className="reorder-list">
                  {drafts.map((draft, index) => (
                    <ReorderCard
                      key={`${draft.key}-${index}`}
                      id={draft.id}
                      sku={draft.sku}
                      explanation={draft.explanation}
                      confidence={draft.confidence}
                      suggestedQty={draft.suggestedQty}
                      costPaise={draft.costPaise}
                      status={draft.status}
                      disabled={busy}
                      onYes={(id) => void decide(id, "confirm")}
                      onNo={(id) => void decide(id, "reject")}
                    />
                  ))}
                </div>
              )}

              <div className="subsection">
                <h3>Owner messages</h3>
                {messages.length === 0 ? (
                  <p className="empty">No owner messages.</p>
                ) : (
                  <ul className="owner-messages">
                    {messages.map((message, index) => {
                      const outbound = message.direction === "out" || message.direction === "outbound";
                      const href =
                        ownerPhone && outbound && !message.blocked ? whatsAppHref(ownerPhone, message.body) : null;
                      const who = outbound ? "Out" : message.direction === "in" || message.direction === "inbound" ? "In" : message.direction || "Message";
                      const lang = htmlLang(message.language);
                      return (
                        <li
                          key={`${message.id}-${index}`}
                          className={message.blocked ? "owner-message blocked" : "owner-message"}
                        >
                          <header className="bubble-head">
                            <span className="who">{who}</span>
                            {message.blocked ? <span className="blocked-label">Blocked</span> : null}
                          </header>
                          <p {...(lang ? { lang } : {})}>{message.body}</p>
                          {href ? (
                            <p className="wa">
                              <a href={href} target="_blank" rel="noreferrer noopener">
                                Open in WhatsApp
                              </a>
                            </p>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </section>

            <section className="panel" aria-labelledby="autonomy-heading">
              <h2 id="autonomy-heading">Autonomy</h2>
              <form
                className="autonomy"
                onSubmit={(event) => {
                  void saveAutonomy(event);
                }}
              >
                <label className="check">
                  <input
                    type="checkbox"
                    checked={enabled}
                    disabled={busy}
                    onChange={(event) => setEnabled(event.target.checked)}
                  />
                  Enabled
                </label>
                <label>
                  Max rupees
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    inputMode="decimal"
                    value={maxRupees}
                    placeholder="200"
                    disabled={busy}
                    onChange={(event) => setMaxRupees(event.target.value)}
                  />
                </label>
                <label>
                  Min confidence
                  <input
                    type="number"
                    min="0"
                    step="any"
                    inputMode="decimal"
                    value={minConfidence}
                    placeholder="0.9"
                    disabled={busy}
                    onChange={(event) => setMinConfidence(event.target.value)}
                  />
                </label>
                <p className="hint">Max amount is in rupees.</p>
                <button type="submit" disabled={busy}>
                  Save
                </button>
              </form>
            </section>
              </TabsContent>
            </Tabs>
          </>
        ) : null}
      </main>
    </div>
  );
}
