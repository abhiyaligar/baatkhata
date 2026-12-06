"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  generateWebhookSecret,
  isValidBotToken,
  isValidWebhookSecret,
  normalizeChatIds,
} from "../../lib/telegram-config-input";

type Source = "dashboard" | "env" | "none" | "unreadable";
type BotKey = "user" | "owner";
type BotStatus = {
  token_set: boolean;
  token_source: Source;
  secret_set: boolean;
  secret_source: Source;
  chat_ids?: string[];
  chat_ids_source?: Source;
  webhook_url: string;
};
type Status = Record<BotKey, BotStatus>;
type Connected = {
  bot_username: string | null;
  webhook_url: string;
  pending_update_count: number;
  last_error_message: string | null;
};

const FALLBACK = "Something went wrong. Please try again.";
const SOURCE_LABEL: Record<Source, string> = { dashboard: "Dashboard", env: "Server setting", none: "not set", unreadable: "saved value cannot be read, enter it again" };

async function readError(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  return typeof body?.error === "string" && body.error ? body.error : FALLBACK;
}

/** Owner > Channels: add or change each Telegram bot's token, webhook secret and chat ids. Saved secrets are never shown. */
export function TelegramBotsCard() {
  const [status, setStatus] = useState<Status | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/owner/telegram", { cache: "no-store" });
      if (!res.ok) throw new Error(await readError(res));
      setStatus((await res.json()) as Status);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error && err.message !== "Failed to fetch" ? err.message : FALLBACK);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <section className="panel od-upi-card" aria-labelledby="telegram-bots-heading">
      <div className="section-head od-section-head">
        <div>
          <h2 id="telegram-bots-heading">Telegram bots</h2>
          <p className="hint">Each bot has its own token and webhook secret. Saved values are never shown here.</p>
        </div>
      </div>
      {loadError ? <p className="hint" role="alert">{loadError}</p> : null}
      {!status && !loadError ? <p className="hint">Loading…</p> : null}
      {status ? (
        <>
          <BotSection bot="user" title="Customer bot (TELEGRAM_USER_BOT_TOKEN)" status={status.user} onSaved={refresh} />
          <BotSection bot="owner" title="Owner bot (TELEGRAM_OWNER_BOT_TOKEN)" status={status.owner} onSaved={refresh} />
        </>
      ) : null}
    </section>
  );
}

function BotSection({ bot, title, status, onSaved }: { bot: BotKey; title: string; status: BotStatus; onSaved: () => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [token, setToken] = useState("");
  const [secret, setSecret] = useState("");
  const [chatIds, setChatIds] = useState("");
  const [clearToken, setClearToken] = useState(false);
  const [clearSecret, setClearSecret] = useState(false);
  const [clearChats, setClearChats] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [connectConfirm, setConnectConfirm] = useState(false);
  const [connected, setConnected] = useState<Connected | null>(null);
  const [saved, setSaved] = useState(false);
  const id = `tg-${bot}`;
  const isOwner = bot === "owner";

  function resetForm() {
    setToken("");
    setSecret("");
    setClearToken(false);
    setClearSecret(false);
    setClearChats(false);
    setConfirming(false);
  }

  function startEdit() {
    resetForm();
    setChatIds((status.chat_ids ?? []).join(", "));
    setError(null);
    setMessage(null);
    setConnected(null);
    setConnectConfirm(false);
    setEditing(true);
  }

  function cancel() {
    resetForm();
    setError(null);
    setEditing(false);
  }

  function review(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const t = token.trim();
    const s = secret.trim();
    if (t && !isValidBotToken(t)) return setError("The bot token should look like 123456789:AbC... with no spaces.");
    if (s && !isValidWebhookSecret(s)) return setError("The webhook secret may use letters, numbers, _ and - only, up to 256 characters.");
    if (isOwner && !clearChats && normalizeChatIds(chatIds) === null) return setError("Chat IDs must be numbers separated by commas.");
    if (!t && !s && !clearToken && !clearSecret && !isOwner) return setError("Enter a token or secret, or choose a value to remove.");
    setError(null);
    setConfirming(true);
  }

  async function save() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const body: Record<string, unknown> = { bot };
      const clear: string[] = [];
      if (clearToken) clear.push("token");
      else if (token.trim()) body.token = token.trim();
      if (clearSecret) clear.push("webhook_secret");
      else if (secret.trim()) body.webhook_secret = secret.trim();
      if (isOwner) {
        if (clearChats) clear.push("owner_chat_ids");
        else {
          const normalized = normalizeChatIds(chatIds);
          if (normalized) body.owner_chat_ids = normalized;
          else if ((status.chat_ids ?? []).length > 0 && status.chat_ids_source === "dashboard") clear.push("owner_chat_ids");
        }
      }
      if (clear.length) body.clear = clear;
      const res = await fetch("/api/owner/telegram", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(await readError(res));
      resetForm();
      setEditing(false);
      setSaved(true);
      setMessage("Telegram settings saved. Press Connect webhook now so Telegram uses the new token and secret. Until then Telegram may be rejected.");
      await onSaved();
    } catch (err) {
      setConfirming(false);
      setError(err instanceof Error && err.message !== "Failed to fetch" ? err.message : FALLBACK);
    } finally {
      setBusy(false);
    }
  }

  async function connect() {
    if (busy) return;
    setBusy(true);
    setError(null);
    setConnectConfirm(false);
    try {
      const res = await fetch("/api/owner/telegram/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ bot }),
      });
      if (!res.ok) throw new Error(await readError(res));
      setConnected((await res.json()) as Connected);
      setMessage(null);
    } catch (err) {
      setError(err instanceof Error && err.message !== "Failed to fetch" ? err.message : FALLBACK);
    } finally {
      setBusy(false);
    }
  }

  const canConnect = status.token_set && (!isOwner || status.secret_set);

  return (
    <div className="autonomy" role="group" aria-labelledby={`${id}-title`}>
      <div className="section-head od-section-head">
        <h3 id={`${id}-title`}>{title}</h3>
        {!editing ? (
          <button type="button" className="bk-btn od-pill" onClick={startEdit}>
            {status.token_set ? "Change" : "Add"}
          </button>
        ) : null}
      </div>
      <ul className="hint">
        <li>Bot token: {status.token_source === "unreadable" ? SOURCE_LABEL.unreadable : status.token_set ? `set (${SOURCE_LABEL[status.token_source]})` : "not set"}</li>
        <li>Webhook secret: {status.secret_source === "unreadable" ? SOURCE_LABEL.unreadable : status.secret_set ? `set (${SOURCE_LABEL[status.secret_source]})` : "not set"}</li>
        {isOwner ? (
          <li>
            Allowed chat IDs:{" "}
            {(status.chat_ids ?? []).length > 0 ? `${status.chat_ids!.join(", ")} (${SOURCE_LABEL[status.chat_ids_source ?? "none"]})` : "none, any chat may try the password"}
          </li>
        ) : null}
        <li>Webhook URL: {status.webhook_url}</li>
      </ul>

      {editing ? (
        <form onSubmit={review} noValidate>
          <label>
            Bot token
            <input type="password" value={token} disabled={busy || clearToken || confirming} autoComplete="off" autoCapitalize="none"
              placeholder={status.token_set ? "Leave blank to keep the current token" : "123456789:AbC..."}
              onChange={(e) => { setToken(e.target.value); setError(null); }} />
          </label>
          {status.token_source === "dashboard" || status.token_source === "unreadable" ? (
            <label>
              <input type="checkbox" checked={clearToken} disabled={busy || confirming} onChange={(e) => setClearToken(e.target.checked)} /> Remove saved token
            </label>
          ) : null}
          <label>
            Webhook secret
            <input type="password" value={secret} disabled={busy || clearSecret || confirming} autoComplete="off" autoCapitalize="none"
              placeholder={status.secret_set ? "Leave blank to keep the current secret" : "Letters and numbers"}
              onChange={(e) => { setSecret(e.target.value); setError(null); }} />
          </label>
          <div className="od-row-actions">
            <button type="button" className="od-btn od-btn-secondary secondary" disabled={busy || clearSecret || confirming}
              onClick={() => { setSecret(generateWebhookSecret()); setError(null); }}>
              Generate secret
            </button>
          </div>
          {status.secret_source === "dashboard" || status.secret_source === "unreadable" ? (
            <label>
              <input type="checkbox" checked={clearSecret} disabled={busy || confirming} onChange={(e) => setClearSecret(e.target.checked)} /> Remove saved secret
            </label>
          ) : null}
          {isOwner ? (
            <>
              <label>
                Allowed chat IDs (optional, comma separated)
                <input type="text" value={chatIds} disabled={busy || clearChats || confirming} autoComplete="off" placeholder="123456789, -100123456789"
                  onChange={(e) => { setChatIds(e.target.value); setError(null); }} />
              </label>
              {status.chat_ids_source === "dashboard" ? (
                <label>
                  <input type="checkbox" checked={clearChats} disabled={busy || confirming} onChange={(e) => setClearChats(e.target.checked)} /> Remove saved chat IDs
                </label>
              ) : null}
            </>
          ) : null}
          {error ? <p className="hint" role="alert">{error}</p> : null}
          {confirming ? (
            <div className="od-row-actions">
              <span className="hint">Save these Telegram settings?</span>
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

      {!editing && (saved || canConnect) ? (
        <div className="od-row-actions">
          {connectConfirm ? (
            <>
              <span className="hint">Register the webhook with Telegram now?</span>
              <button type="button" className="od-btn od-btn-primary" disabled={busy} onClick={() => void connect()}>
                {busy ? "Connecting…" : "Yes, connect"}
              </button>
              <button type="button" className="od-btn od-btn-secondary secondary" disabled={busy} onClick={() => setConnectConfirm(false)}>Cancel</button>
            </>
          ) : (
            <button type="button" className="od-btn od-btn-secondary secondary" disabled={busy || !canConnect} onClick={() => setConnectConfirm(true)}>
              Connect webhook
            </button>
          )}
        </div>
      ) : null}
      {connected ? (
        <p className="hint" role="status">
          Connected{connected.bot_username ? ` as @${connected.bot_username}` : ""}. Webhook: {connected.webhook_url}. Pending updates: {connected.pending_update_count}.
          {connected.last_error_message ? ` Telegram reported: ${connected.last_error_message}` : ""}
        </p>
      ) : null}
    </div>
  );
}
