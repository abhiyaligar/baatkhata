"use client";

import { useEffect, useState } from "react";
import {
  applyBkFontScale,
  BK_FONT_SCALE_MAX,
  BK_FONT_SCALE_MIN,
  BK_FONT_SCALE_STEP,
  bumpBkFontScale,
  readBkFontScale,
} from "../../lib/font-scale";
import { resolveInitialDark, writeBkTheme } from "../../lib/theme";
import "../glass-theme.css";

type Customer = {
  id: string;
  email: string;
  name: string;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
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

export default function SettingsPage() {
  const [dark, setDark] = useState(false);
  const [fontScale, setFontScale] = useState(1);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [ownerOpen, setOwnerOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setDark(resolveInitialDark());
    const scale = readBkFontScale();
    setFontScale(scale);
    applyBkFontScale(scale);
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const [authRes, ownerRes] = await Promise.all([
          fetch("/api/auth/session", { cache: "no-store" }),
          fetch("/api/owner/session", { cache: "no-store" }),
        ]);
        const authBody = await readBody(authRes);
        const ownerBody = await readBody(ownerRes);
        if (cancelled) return;

        const authRoot = asRecord(authBody);
        const customerRaw = authRoot ? asRecord(authRoot.customer) : null;
        if (authRoot?.authenticated === true && customerRaw && typeof customerRaw.id === "string") {
          setCustomer({
            id: customerRaw.id,
            email: typeof customerRaw.email === "string" ? customerRaw.email : "",
            name: typeof customerRaw.name === "string" ? customerRaw.name : "",
          });
        } else {
          setCustomer(null);
        }

        const ownerRoot = asRecord(ownerBody);
        setOwnerOpen(ownerRes.ok && Boolean(ownerRoot && ownerRoot.ok === true));
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Could not load settings.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  function toggleDark() {
    setDark((prev) => {
      const next = !prev;
      writeBkTheme(next ? "dark" : "light");
      return next;
    });
  }

  function shrinkFont() {
    setFontScale(bumpBkFontScale(-BK_FONT_SCALE_STEP));
  }

  function growFont() {
    setFontScale(bumpBkFontScale(BK_FONT_SCALE_STEP));
  }

  async function logoutCustomer() {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/auth/logout", { method: "POST", cache: "no-store" });
      const body = await readBody(res);
      if (!res.ok) {
        const root = asRecord(body);
        throw new Error(typeof root?.error === "string" ? root.error : `Logout failed (${res.status})`);
      }
      setCustomer(null);
      setNotice("Signed out of Counter.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not log out of Counter.");
    } finally {
      setBusy(false);
    }
  }

  async function logoutOwner() {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/owner/logout", { method: "POST", cache: "no-store" });
      const body = await readBody(res);
      if (!res.ok) {
        const root = asRecord(body);
        throw new Error(typeof root?.error === "string" ? root.error : `Logout failed (${res.status})`);
      }
      setOwnerOpen(false);
      setNotice("Owner desk locked.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not log out of Owner.");
    } finally {
      setBusy(false);
    }
  }

  const scalePct = Math.round(fontScale * 100);

  return (
    <div className={`bk-app${dark ? " dark" : ""}`}>
      <div className="bk-shell bk-settings-shell">
        <header className="bk-settings-head">
          <div>
            <p className="bk-settings-kicker">BaatKhata</p>
            <h1>Settings</h1>
            <p className="hint">Theme, type size, and sign-out. Client prefs stay on this device.</p>
          </div>
          <nav className="bk-settings-nav" aria-label="Back to workspace">
            <a href="/">Home</a>
            <a href="/counter">Counter</a>
            <a href="/owner">Owner</a>
          </nav>
        </header>

        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        {notice ? (
          <p className="notice" role="status">
            {notice}
          </p>
        ) : null}

        <section className="bk-card bk-settings-card" aria-labelledby="prefs-heading">
          <h2 id="prefs-heading">Appearance</h2>
          <div className="bk-settings-row">
            <div>
              <p className="bk-settings-label">Theme</p>
              <p className="hint">Clean Desk light / dark. Shared across Counter and Owner.</p>
            </div>
            <button
              type="button"
              className="bk-btn"
              aria-pressed={dark}
              onClick={toggleDark}
            >
              {dark ? "Dark · switch to light" : "Light · switch to dark"}
            </button>
          </div>
          <div className="bk-settings-row">
            <div>
              <p className="bk-settings-label">Font size</p>
              <p className="hint">Client-only scale ({scalePct}%). Rem-based UI only.</p>
            </div>
            <div className="bk-font-scale" role="group" aria-label="Font size">
              <button
                type="button"
                className="bk-icon-btn bk-font-scale-btn"
                aria-label="Decrease font size"
                title="Smaller text"
                disabled={fontScale <= BK_FONT_SCALE_MIN + 0.001}
                onClick={shrinkFont}
              >
                A−
              </button>
              <button
                type="button"
                className="bk-icon-btn bk-font-scale-btn"
                aria-label="Increase font size"
                title="Larger text"
                disabled={fontScale >= BK_FONT_SCALE_MAX - 0.001}
                onClick={growFont}
              >
                A+
              </button>
            </div>
          </div>
        </section>

        <section className="bk-card bk-settings-card" aria-labelledby="session-heading">
          <h2 id="session-heading">Session</h2>
          {loading ? <p className="empty">Checking sessions…</p> : null}
          {!loading && !customer && !ownerOpen ? (
            <p className="hint">No active Counter or Owner session on this browser.</p>
          ) : null}
          {customer ? (
            <div className="bk-settings-row">
              <div>
                <p className="bk-settings-label">Counter</p>
                <p className="hint">
                  Signed in as {customer.name || customer.email}
                  {customer.email ? ` · ${customer.email}` : ""}
                </p>
              </div>
              <button type="button" className="bk-btn" disabled={busy} onClick={() => void logoutCustomer()}>
                {busy ? "Working…" : "Log out"}
              </button>
            </div>
          ) : null}
          {ownerOpen ? (
            <div className="bk-settings-row">
              <div>
                <p className="bk-settings-label">Owner desk</p>
                <p className="hint">PIN session is unlocked on this device.</p>
              </div>
              <button type="button" className="bk-btn" disabled={busy} onClick={() => void logoutOwner()}>
                {busy ? "Working…" : "Log out"}
              </button>
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}
