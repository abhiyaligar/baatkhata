"use client";

import { useState, type FormEvent } from "react";
import { isValidUpiVpa, upiVpaNeedsSetup } from "../../lib/shop-profile";

/** Owner > Channels: shows the shop UPI ID and lets the owner change it. Nothing saves until the owner presses Save. */
export function ShopUpiCard({ upiVpa, onSaved }: { upiVpa: string | null; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const loaded = upiVpa !== null;
  const needsSetup = loaded && upiVpaNeedsSetup(upiVpa);

  function startEdit() {
    setValue(needsSetup ? "" : upiVpa ?? "");
    setError(null);
    setMessage(null);
    setEditing(true);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const next = value.replace(/\s+/g, " ").trim();
    if (!isValidUpiVpa(next)) {
      setError("Enter a UPI ID like name@bank.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      // The profile endpoint replaces name, hours and GST too, so send the current values back unchanged.
      const currentRes = await fetch("/api/shop", { cache: "no-store" });
      const current = (await currentRes.json().catch(() => null)) as Record<string, unknown> | null;
      if (!currentRes.ok || !current) throw new Error("Could not read the current shop profile.");
      const res = await fetch("/api/shop", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          shop_id: current.id,
          name: current.name,
          upi_vpa: next,
          hours: current.hours ?? "",
          gst_number: current.gst_number ?? "",
        }),
      });
      const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (!res.ok) throw new Error(typeof body?.error === "string" ? body.error : `Save failed (${res.status})`);
      setEditing(false);
      setMessage("UPI ID saved.");
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the UPI ID.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel od-upi-card" aria-labelledby="shop-upi-heading">
      <div className="section-head od-section-head">
        <div>
          <h2 id="shop-upi-heading">Shop UPI ID</h2>
          <p className="hint">Customers pay UPI orders to this ID.</p>
        </div>
        {!editing ? (
          <button type="button" className="bk-btn od-pill" disabled={!loaded} onClick={startEdit}>
            {needsSetup ? "Set UPI ID" : "Change UPI ID"}
          </button>
        ) : null}
      </div>
      {!editing ? (
        <p>
          Current: <strong>{!loaded ? "loading…" : needsSetup && !upiVpa ? "not set" : upiVpa}</strong>
          {needsSetup && upiVpa ? " (placeholder, not a real account)" : ""}
        </p>
      ) : (
        <form className="autonomy" onSubmit={(event) => void save(event)} noValidate>
          <label>
            New UPI ID
            <input
              type="text"
              value={value}
              disabled={busy}
              autoFocus
              autoComplete="off"
              autoCapitalize="none"
              placeholder="name@bank"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "shop-upi-error" : undefined}
              onChange={(event) => {
                setValue(event.target.value);
                setError(null);
              }}
            />
          </label>
          {error ? (
            <p id="shop-upi-error" className="hint" role="alert">
              {error}
            </p>
          ) : null}
          <div className="od-row-actions">
            <button className="od-btn od-btn-primary" type="submit" disabled={busy || !value.trim()}>
              {busy ? "Saving…" : "Save UPI ID"}
            </button>
            <button type="button" className="od-btn od-btn-secondary secondary" disabled={busy} onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}
      {message && !editing ? <p className="hint" role="status">{message}</p> : null}
    </section>
  );
}
