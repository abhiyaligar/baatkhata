"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { generateWebhookSecret } from "../../lib/telegram-config-input";
import {
  isValidAppSecret,
  isValidPhoneNumberId,
  isValidVerifyToken,
  isValidWhatsAppToken,
  WA_INPUT_ERRORS,
} from "../../lib/whatsapp-config-input";

type Source = "dashboard" | "env" | "none" | "unreadable";
type Status = {
  token_set: boolean;
  token_source: Source;
  phone_number_id_set: boolean;
  phone_number_id_source: Source;
  verify_token_set: boolean;
  verify_token_source: Source;
  app_secret_set: boolean;
  app_secret_source: Source;
  unknown: boolean;
  warnings: string[];
  callback_url: string;
};
type Probe = { ok: true; display_phone_number: string | null; verified_name: string | null } | { ok: false; message: string };
type Field = "token" | "phone_number_id" | "verify_token" | "app_secret";

const FALLBACK = "Something went wrong. Please try again.";
const SOURCE_LABEL: Record<Source, string> = { dashboard: "Dashboard", env: "Server setting", none: "not set", unreadable: "saved value cannot be read, enter it again" };

async function readError(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  return typeof body?.error === "string" && body.error ? body.error : FALLBACK;
}

function errorText(err: unknown): string {
  return err instanceof Error && err.message !== "Failed to fetch" ? err.message : FALLBACK;
}

function describe(set: boolean, source: Source): string {
  if (source === "unreadable") return SOURCE_LABEL.unreadable;
  return set ? `set (${SOURCE_LABEL[source]})` : "not set";
}

/** Owner > Channels: connect the WhatsApp Cloud API. Saved values are never loaded back into the browser. */
export function WhatsAppCard() {
  const [status, setStatus] = useState<Status | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [token, setToken] = useState("");
  const [phoneId, setPhoneId] = useState("");
  const [verify, setVerify] = useState("");
  const [appSecret, setAppSecret] = useState("");
  const [clear, setClear] = useState<Set<Field>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  /** The verify token the owner just typed or generated, kept only until the page reloads so it can be copied to Meta. */
  const [verifyToCopy, setVerifyToCopy] = useState<string | null>(null);
  const [probe, setProbe] = useState<Probe | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/owner/whatsapp", { cache: "no-store" });
      if (!res.ok) throw new Error(await readError(res));
      setStatus((await res.json()) as Status);
      setLoadError(null);
    } catch (err) {
      setLoadError(errorText(err));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  function resetForm() {
    setToken("");
    setPhoneId("");
    setVerify("");
    setAppSecret("");
    setClear(new Set());
    setConfirming(false);
  }

  function startEdit() {
    resetForm();
    setError(null);
    setMessage(null);
    setProbe(null);
    setEditing(true);
  }

  function cancel() {
    resetForm();
    setError(null);
    setEditing(false);
  }

  function toggleClear(field: Field, on: boolean) {
    setClear((prev) => {
      const next = new Set(prev);
      if (on) next.add(field);
      else next.delete(field);
      return next;
    });
  }

  function review(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (token.trim() && !isValidWhatsAppToken(token)) return setError(WA_INPUT_ERRORS.token);
    if (phoneId.trim() && !isValidPhoneNumberId(phoneId)) return setError(WA_INPUT_ERRORS.phone_number_id);
    if (verify.trim() && !isValidVerifyToken(verify)) return setError(WA_INPUT_ERRORS.verify_token);
    if (appSecret.trim() && !isValidAppSecret(appSecret)) return setError(WA_INPUT_ERRORS.app_secret);
    if (!token.trim() && !phoneId.trim() && !verify.trim() && !appSecret.trim() && clear.size === 0) {
      return setError("Enter at least one value, or choose a value to remove.");
    }
    setError(null);
    setConfirming(true);
  }

  async function save() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const body: Record<string, unknown> = {};
      const values: Record<Field, string> = { token, phone_number_id: phoneId, verify_token: verify, app_secret: appSecret };
      for (const field of Object.keys(values) as Field[]) {
        if (!clear.has(field) && values[field].trim()) body[field] = values[field].trim();
      }
      if (clear.size) body.clear = [...clear];
      const res = await fetch("/api/owner/whatsapp", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(await readError(res));
      setStatus((await res.json()) as Status);
      setVerifyToCopy(!clear.has("verify_token") && verify.trim() ? verify.trim() : null);
      resetForm();
      setEditing(false);
      setMessage("WhatsApp settings saved. Press Test connection to check them with Meta.");
    } catch (err) {
      setConfirming(false);
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function test() {
    if (busy) return;
    setBusy(true);
    setError(null);
    setProbe(null);
    try {
      const res = await fetch("/api/owner/whatsapp/test", { method: "POST", cache: "no-store" });
      if (!res.ok) throw new Error(await readError(res));
      setProbe((await res.json()) as Probe);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function copy(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(label);
    } catch {
      setCopied(null);
      setError("Could not copy. Select the text and copy it by hand.");
    }
  }

  const canClear = (source: Source) => source === "dashboard" || source === "unreadable";

  return (
    <section className="panel od-upi-card" aria-labelledby="whatsapp-card-heading">
      <div className="section-head od-section-head">
        <div>
          <h2 id="whatsapp-card-heading">WhatsApp</h2>
          <p className="hint">Connect the WhatsApp Cloud API from Meta. Saved values are stored encrypted and never shown here.</p>
        </div>
        {status && !editing ? (
          <button type="button" className="bk-btn od-pill" onClick={startEdit}>
            {status.token_set ? "Change" : "Connect"}
          </button>
        ) : null}
      </div>
      {loadError ? <p className="hint" role="alert">{loadError}</p> : null}
      {!status && !loadError ? <p className="hint">Loading…</p> : null}
      {status ? (
        <>
          <ul className="hint">
            <li>Access token: {describe(status.token_set, status.token_source)}</li>
            <li>Phone number ID: {describe(status.phone_number_id_set, status.phone_number_id_source)}</li>
            <li>Verify token: {describe(status.verify_token_set, status.verify_token_source)}</li>
            <li>App secret: {describe(status.app_secret_set, status.app_secret_source)}</li>
            <li>
              Callback URL: {status.callback_url}{" "}
              <button type="button" className="od-btn od-btn-secondary secondary" onClick={() => void copy("url", status.callback_url)}>
                {copied === "url" ? "Copied" : "Copy"}
              </button>
            </li>
            {verifyToCopy ? (
              <li>
                Verify token to paste in Meta: <code>{verifyToCopy}</code>{" "}
                <button type="button" className="od-btn od-btn-secondary secondary" onClick={() => void copy("verify", verifyToCopy)}>
                  {copied === "verify" ? "Copied" : "Copy"}
                </button>
              </li>
            ) : null}
          </ul>
          {status.warnings.length > 0 ? (
            <ul className="hint" role="status">
              {status.warnings.map((w) => <li key={w}>{w}</li>)}
            </ul>
          ) : null}
          <details className="hint">
            <summary>How to connect in Meta</summary>
            <ol>
              <li>In Meta for Developers, open your app and add the WhatsApp product.</li>
              <li>Under WhatsApp, API Setup, copy the access token and the phone number ID into this card.</li>
              <li>Under App settings, Basic, copy the app secret into this card.</li>
              <li>Generate a verify token here and save.</li>
              <li>Under WhatsApp, Configuration, set the callback URL and the verify token shown above, then subscribe to messages.</li>
              <li>Press Test connection.</li>
            </ol>
          </details>

          {editing ? (
            <form onSubmit={review} noValidate>
              <label>
                Access token
                <input type="password" value={token} disabled={busy || clear.has("token") || confirming} autoComplete="off" autoCapitalize="none"
                  placeholder={status.token_set ? "Leave blank to keep the current token" : "EAA..."}
                  onChange={(e) => { setToken(e.target.value); setError(null); }} />
              </label>
              {canClear(status.token_source) ? (
                <label>
                  <input type="checkbox" checked={clear.has("token")} disabled={busy || confirming} onChange={(e) => toggleClear("token", e.target.checked)} /> Remove saved token
                </label>
              ) : null}
              <label>
                Phone number ID
                <input type="text" inputMode="numeric" value={phoneId} disabled={busy || clear.has("phone_number_id") || confirming} autoComplete="off"
                  placeholder={status.phone_number_id_set ? "Leave blank to keep the current ID" : "Digits from API Setup"}
                  onChange={(e) => { setPhoneId(e.target.value); setError(null); }} />
              </label>
              {canClear(status.phone_number_id_source) ? (
                <label>
                  <input type="checkbox" checked={clear.has("phone_number_id")} disabled={busy || confirming} onChange={(e) => toggleClear("phone_number_id", e.target.checked)} /> Remove saved phone number ID
                </label>
              ) : null}
              <label>
                Verify token
                <input type="text" value={verify} disabled={busy || clear.has("verify_token") || confirming} autoComplete="off" autoCapitalize="none"
                  placeholder={status.verify_token_set ? "Leave blank to keep the current verify token" : "Letters and numbers"}
                  onChange={(e) => { setVerify(e.target.value); setError(null); }} />
              </label>
              <div className="od-row-actions">
                <button type="button" className="od-btn od-btn-secondary secondary" disabled={busy || clear.has("verify_token") || confirming}
                  onClick={() => { setVerify(generateWebhookSecret()); setError(null); }}>
                  Generate verify token
                </button>
              </div>
              {canClear(status.verify_token_source) ? (
                <label>
                  <input type="checkbox" checked={clear.has("verify_token")} disabled={busy || confirming} onChange={(e) => toggleClear("verify_token", e.target.checked)} /> Remove saved verify token
                </label>
              ) : null}
              <label>
                App secret
                <input type="password" value={appSecret} disabled={busy || clear.has("app_secret") || confirming} autoComplete="off" autoCapitalize="none"
                  placeholder={status.app_secret_set ? "Leave blank to keep the current app secret" : "From App settings, Basic"}
                  onChange={(e) => { setAppSecret(e.target.value); setError(null); }} />
              </label>
              {canClear(status.app_secret_source) ? (
                <label>
                  <input type="checkbox" checked={clear.has("app_secret")} disabled={busy || confirming} onChange={(e) => toggleClear("app_secret", e.target.checked)} /> Remove saved app secret
                </label>
              ) : null}
              {error ? <p className="hint" role="alert">{error}</p> : null}
              {confirming ? (
                <div className="od-row-actions">
                  <span className="hint">
                    {clear.size > 0 ? `Save these WhatsApp settings and remove ${clear.size === 1 ? "1 saved value" : `${clear.size} saved values`}?` : "Save these WhatsApp settings?"}
                  </span>
                  <button type="button" className="od-btn od-btn-primary" disabled={busy} onClick={() => void save()}>
                    {busy ? "Saving…" : "Yes, save"}
                  </button>
                  <button type="button" className="od-btn od-btn-secondary secondary" disabled={busy} onClick={() => setConfirming(false)}>
                    Back
                  </button>
                </div>
              ) : (
                <div className="od-row-actions">
                  <button className="od-btn od-btn-primary" type="submit" disabled={busy}>Save</button>
                  <button type="button" className="od-btn od-btn-secondary secondary" disabled={busy} onClick={cancel}>Cancel</button>
                </div>
              )}
            </form>
          ) : null}

          {!editing && error ? <p className="hint" role="alert">{error}</p> : null}
          {!editing && message ? <p className="hint" role="status">{message}</p> : null}
          {!editing ? (
            <div className="od-row-actions">
              <button type="button" className="od-btn od-btn-secondary secondary" disabled={busy || !status.token_set || !status.phone_number_id_set} onClick={() => void test()}>
                {busy ? "Testing…" : "Test connection"}
              </button>
            </div>
          ) : null}
          {probe ? (
            <p className="hint" role="status">
              {probe.ok
                ? `Connected${probe.display_phone_number ? ` to ${probe.display_phone_number}` : ""}${probe.verified_name ? ` (${probe.verified_name})` : ""}.`
                : probe.message}
            </p>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
