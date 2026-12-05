"use client";

import { useEffect, useState } from "react";
import {
  CHAT_LANGUAGE_PREFERENCE_OPTIONS,
  DEFAULT_CHAT_LANGUAGE,
  parseChatLanguagePreference,
  readBkChatLanguage,
  writeBkChatLanguage,
  type ChatLanguagePreference,
} from "../../lib/chat-language-preference";
import {
  applyBkFontScale,
  BK_FONT_SCALE_MAX,
  BK_FONT_SCALE_MIN,
  BK_FONT_SCALE_STEP,
  bumpBkFontScale,
  readBkFontScale,
} from "../../lib/font-scale";
import { clearAllOwnerChats } from "../../lib/owner-ai-chats";
import { resolveInitialDark, writeBkTheme } from "../../lib/theme";
import { upiVpaNeedsSetup } from "../../lib/shop-profile";
import "../glass-theme.css";

type Customer = {
  id: string;
  email: string;
  name: string;
  language: ChatLanguagePreference;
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
  const [shopId, setShopId] = useState<string | null>(null);
  const [chatLanguage, setChatLanguage] = useState<ChatLanguagePreference>(DEFAULT_CHAT_LANGUAGE);
  const [profile, setProfile] = useState({ name: "", upiVpa: "", hours: "", gstNumber: "" });
  const [pinForm, setPinForm] = useState({ current: "", next: "", confirm: "" });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setDark(resolveInitialDark());
    const scale = readBkFontScale();
    setFontScale(scale);
    applyBkFontScale(scale);
    const stored = readBkChatLanguage();
    if (stored) setChatLanguage(stored);
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const [authRes, ownerRes, shopRes] = await Promise.all([
          fetch("/api/auth/session", { cache: "no-store" }),
          fetch("/api/owner/session", { cache: "no-store" }),
          fetch("/api/shop", { cache: "no-store" }),
        ]);
        const authBody = await readBody(authRes);
        const ownerBody = await readBody(ownerRes);
        const shopBody = await readBody(shopRes);
        if (cancelled) return;

        const authRoot = asRecord(authBody);
        const customerRaw = authRoot ? asRecord(authRoot.customer) : null;
        let nextLanguage: ChatLanguagePreference | null = null;
        if (authRoot?.authenticated === true && customerRaw && typeof customerRaw.id === "string") {
          const language = parseChatLanguagePreference(customerRaw.language);
          setCustomer({
            id: customerRaw.id,
            email: typeof customerRaw.email === "string" ? customerRaw.email : "",
            name: typeof customerRaw.name === "string" ? customerRaw.name : "",
            language,
          });
          nextLanguage = language;
        } else {
          setCustomer(null);
        }

        const ownerRoot = asRecord(ownerBody);
        const ownerUnlocked = ownerRes.ok && Boolean(ownerRoot && ownerRoot.ok === true);
        setOwnerOpen(ownerUnlocked);

        const shopRoot = asRecord(shopBody);
        if (shopRes.ok && shopRoot && typeof shopRoot.id === "string") {
          setShopId(shopRoot.id);
          setProfile({
            name: typeof shopRoot.name === "string" ? shopRoot.name : "",
            upiVpa: typeof shopRoot.upi_vpa === "string" ? shopRoot.upi_vpa : "",
            hours: typeof shopRoot.hours === "string" ? shopRoot.hours : "",
            gstNumber: typeof shopRoot.gst_number === "string" ? shopRoot.gst_number : "",
          });
          if (!nextLanguage && ownerUnlocked) {
            nextLanguage = parseChatLanguagePreference(shopRoot.owner_language, "hi");
          }
        } else {
          setShopId(null);
        }

        if (nextLanguage) {
          setChatLanguage(nextLanguage);
          writeBkChatLanguage(nextLanguage);
        } else {
          const stored = readBkChatLanguage();
          if (stored) setChatLanguage(stored);
        }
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

  async function saveChatLanguage(next: ChatLanguagePreference) {
    if (busy) return;
    const previous = chatLanguage;
    setChatLanguage(next);
    writeBkChatLanguage(next);
    if (!customer && !ownerOpen) {
      setNotice("Saved on this device. Sign in or unlock Owner to keep it on the account.");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const tasks: Promise<Response>[] = [];
      if (customer) {
        tasks.push(
          fetch("/api/auth/language", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            cache: "no-store",
            body: JSON.stringify({ language: next }),
          }),
        );
      }
      if (ownerOpen) {
        tasks.push(
          fetch("/api/owner/language", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            cache: "no-store",
            body: JSON.stringify({ language: next, shop_id: shopId }),
          }),
        );
      }
      const results = await Promise.all(tasks);
      for (const res of results) {
        const body = await readBody(res);
        if (!res.ok) {
          const root = asRecord(body);
          throw new Error(typeof root?.error === "string" ? root.error : `Save failed (${res.status})`);
        }
        const root = asRecord(body);
        const customerRaw = root ? asRecord(root.customer) : null;
        if (customerRaw && typeof customerRaw.id === "string") {
          setCustomer({
            id: customerRaw.id,
            email: typeof customerRaw.email === "string" ? customerRaw.email : customer?.email ?? "",
            name: typeof customerRaw.name === "string" ? customerRaw.name : customer?.name ?? "",
            language: parseChatLanguagePreference(customerRaw.language, next),
          });
        }
      }
      setNotice(
        customer && ownerOpen
          ? "Default chat language saved for Counter and Owner."
          : customer
            ? "Default chat language saved to your Counter account."
            : "Default chat language saved for Owner AI.",
      );
    } catch (err) {
      setChatLanguage(previous);
      writeBkChatLanguage(previous);
      setError(err instanceof Error ? err.message : "Could not save chat language.");
    } finally {
      setBusy(false);
    }
  }

  async function saveProfile() {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/shop", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          shop_id: shopId,
          name: profile.name,
          upi_vpa: profile.upiVpa,
          hours: profile.hours,
          gst_number: profile.gstNumber,
        }),
      });
      const body = await readBody(res);
      if (!res.ok) {
        const root = asRecord(body);
        throw new Error(typeof root?.error === "string" ? root.error : `Save failed (${res.status})`);
      }
      setNotice("Shop profile saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the shop profile.");
    } finally {
      setBusy(false);
    }
  }

  async function changePin() {
    if (busy) return;
    setError(null);
    setNotice(null);
    if (pinForm.next !== pinForm.confirm) {
      setError("The new PIN and the confirmation do not match.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/owner/pin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ current_pin: pinForm.current, new_pin: pinForm.next }),
      });
      const body = await readBody(res);
      if (!res.ok) {
        const root = asRecord(body);
        throw new Error(typeof root?.error === "string" ? root.error : `PIN change failed (${res.status})`);
      }
      setPinForm({ current: "", next: "", confirm: "" });
      setNotice("Owner PIN changed. Use the new PIN next time you unlock the desk.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not change the PIN.");
    } finally {
      setBusy(false);
    }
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
      try {
        clearAllOwnerChats(window.localStorage);
      } catch {
        /* storage blocked */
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
  const languageHint = customer
    ? ownerOpen
      ? "Used as the default for Counter chats and Owner AI replies."
      : "Used as the default language for your Counter chats."
    : ownerOpen
      ? "Used as the default language for Owner AI replies."
      : "Saved on this device until you sign in or unlock Owner.";

  return (
    <div className={`bk-app${dark ? " dark" : ""}`}>
      <div className="bk-shell bk-settings-shell">
        <header className="bk-settings-head">
          <div>
            <p className="bk-settings-kicker">BaatKhata</p>
            <h1>Settings</h1>
            <p className="hint">Theme, type size, chat language, shop profile, owner PIN, and sign-out.</p>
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

        <section className="bk-card bk-settings-card" aria-labelledby="chat-lang-heading">
          <h2 id="chat-lang-heading">Chat language</h2>
          <div className="bk-settings-row">
            <div>
              <p className="bk-settings-label">Default language</p>
              <p className="hint">{languageHint}</p>
            </div>
            <label className="bk-settings-select">
              <span className="sr-only">Default chat language</span>
              <select
                value={chatLanguage}
                disabled={busy || loading}
                aria-label="Default chat language"
                onChange={(event) => {
                  void saveChatLanguage(parseChatLanguagePreference(event.target.value));
                }}
              >
                {CHAT_LANGUAGE_PREFERENCE_OPTIONS.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </section>

        {ownerOpen ? (
          <>
            <section className="bk-card bk-settings-card" aria-labelledby="shop-profile-heading">
              <h2 id="shop-profile-heading">Shop profile</h2>
              <form
                className="bk-settings-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void saveProfile();
                }}
              >
                <label>
                  Shop name
                  <input value={profile.name} maxLength={80} required disabled={busy} onChange={(event) => setProfile({ ...profile, name: event.target.value })} />
                </label>
                <label>
                  UPI ID
                  <input value={profile.upiVpa} maxLength={80} required placeholder="shop@bank" disabled={busy} onChange={(event) => setProfile({ ...profile, upiVpa: event.target.value })} />
                  {upiVpaNeedsSetup(profile.upiVpa) ? (
                    <span className="hint" role="note">
                      Enter your own UPI ID. Until then customer UPI payments cannot reach you.
                    </span>
                  ) : null}
                </label>
                <label>
                  Opening hours
                  <input value={profile.hours} maxLength={120} placeholder="Mon to Sat, 8 am to 9 pm" disabled={busy} onChange={(event) => setProfile({ ...profile, hours: event.target.value })} />
                </label>
                <label>
                  GST number (optional)
                  <input value={profile.gstNumber} maxLength={15} placeholder="15 character GSTIN" disabled={busy} onChange={(event) => setProfile({ ...profile, gstNumber: event.target.value.toUpperCase() })} />
                </label>
                <button type="submit" className="bk-btn" disabled={busy}>
                  {busy ? "Working…" : "Save profile"}
                </button>
              </form>
            </section>

            <section className="bk-card bk-settings-card" aria-labelledby="owner-pin-heading">
              <h2 id="owner-pin-heading">Owner PIN</h2>
              <p className="hint">4 to 12 digits. Wrong current PINs count toward the same lockout as the unlock screen.</p>
              <form
                className="bk-settings-form"
                autoComplete="off"
                onSubmit={(event) => {
                  event.preventDefault();
                  void changePin();
                }}
              >
                <input type="text" name="username" value="owner" autoComplete="username" readOnly hidden />
                <label>
                  Current PIN
                  <input type="password" inputMode="numeric" autoComplete="current-password" value={pinForm.current} required disabled={busy} onChange={(event) => setPinForm({ ...pinForm, current: event.target.value })} />
                </label>
                <label>
                  New PIN
                  <input type="password" inputMode="numeric" autoComplete="new-password" value={pinForm.next} required minLength={4} maxLength={12} disabled={busy} onChange={(event) => setPinForm({ ...pinForm, next: event.target.value })} />
                </label>
                <label>
                  Confirm new PIN
                  <input type="password" inputMode="numeric" autoComplete="new-password" value={pinForm.confirm} required minLength={4} maxLength={12} disabled={busy} onChange={(event) => setPinForm({ ...pinForm, confirm: event.target.value })} />
                </label>
                <button type="submit" className="bk-btn" disabled={busy}>
                  {busy ? "Working…" : "Change PIN"}
                </button>
              </form>
            </section>
          </>
        ) : null}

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
