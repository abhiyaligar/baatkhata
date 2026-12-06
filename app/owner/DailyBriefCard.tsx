"use client";

import { useCallback, useEffect, useState } from "react";

type BriefView = {
  enabled: boolean;
  send_time: string;
  channel: string;
  telegram_bot?: string;
  channel_gap: string | null;
  last_send: { brief_day: string; status: string; channel: string | null; error: string | null; sent_at: string | null } | null;
};

function lastSendText(last: BriefView["last_send"]): string {
  if (!last) return "Not sent yet.";
  if (last.status === "sent") return `Sent for ${last.brief_day}${last.sent_at ? ` at ${new Date(last.sent_at).toLocaleString()}` : ""}${last.channel ? ` on ${last.channel}` : ""}.`;
  if (last.status === "failed") return `Failed for ${last.brief_day}: ${last.error ?? "unknown error"}.`;
  if (last.status === "no_channel") return `Not sent on ${last.brief_day}: no channel is set up.`;
  return `Sending for ${last.brief_day}.`;
}

/** Owner > Channels: daily brief on/off, send time, where it goes, last send and a preview that sends nothing. */
export function DailyBriefCard({ shopId }: { shopId?: string | null }) {
  const [view, setView] = useState<BriefView | null>(null);
  const [enabled, setEnabled] = useState(true);
  const [time, setTime] = useState("08:00");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!shopId) return;
    try {
      const res = await fetch(`/api/owner/daily-brief?shop_id=${encodeURIComponent(shopId)}`, { cache: "no-store" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Could not load the daily brief");
      setView(body as BriefView);
      setEnabled((body as BriefView).enabled);
      setTime((body as BriefView).send_time);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Could not load the daily brief");
    }
  }, [shopId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function save() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/owner/daily-brief", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ shop_id: shopId, enabled, send_time: time }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Could not save");
      setView(body as BriefView);
      setMessage("Saved.");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }

  async function sendNow() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/owner/daily-brief/send-now", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ shop_id: shopId }),
      });
      const body = await res.json();
      if (res.ok) setMessage(`Brief sent on ${body.channel === "telegram" ? "Telegram" : "WhatsApp"}.`);
      else if (res.status === 400 && typeof body.error === "string") setMessage(`The brief was not sent. ${body.error}`);
      else setMessage("The brief was not sent. The channel did not accept it. Check the channel settings and try again.");
      void load();
    } catch {
      setMessage("The brief was not sent. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  }

  async function showPreview() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/owner/daily-brief/preview?shop_id=${encodeURIComponent(shopId ?? "")}`, { cache: "no-store" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Could not build the preview");
      setPreview(String(body.text ?? ""));
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Could not build the preview");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel od-daily-brief-card" aria-labelledby="daily-brief-heading">
      <div className="section-head od-section-head">
        <div>
          <h2 id="daily-brief-heading">Daily brief</h2>
          <p className="hint">Yesterday&apos;s sales, stock, udhaar and vendor dues, sent to you once a day (India time).</p>
        </div>
      </div>
      {!view && !message ? <p className="hint">Loading...</p> : null}
      {view ? (
        <div className="grid gap-3">
          <label>
            <input type="checkbox" checked={enabled} disabled={busy} onChange={(event) => setEnabled(event.target.checked)} /> Send the brief every day
          </label>
          <label>
            Send at (India time)
            <input type="time" value={time} disabled={busy} onChange={(event) => setTime(event.target.value)} />
          </label>
          <p className="hint">
            Goes to: {view.channel === "none" ? "no channel" : view.channel === "telegram" ? `Telegram (${view.telegram_bot === "owner" ? "owner bot" : "customer bot"})` : "WhatsApp"}.
          </p>
          {view.channel_gap ? (
            <p className="hint" role="alert">
              {view.channel_gap}
            </p>
          ) : null}
          <p className="hint">Last send: {lastSendText(view.last_send)}</p>
          <div className="od-row-actions">
            <button className="od-btn od-btn-primary" type="button" disabled={busy || !time} onClick={() => void save()}>
              Save
            </button>
            <button type="button" className="od-btn od-btn-secondary secondary" disabled={busy} onClick={() => void showPreview()}>
              Preview brief
            </button>
            <button type="button" className="od-btn od-btn-secondary secondary" disabled={busy} onClick={() => void sendNow()}>
              Send test brief now
            </button>
          </div>
        </div>
      ) : null}
      {message ? <p className="hint">{message}</p> : null}
      {preview !== null ? <pre className="od-brief-preview" style={{ whiteSpace: "pre-wrap" }}>{preview}</pre> : null}
    </section>
  );
}
