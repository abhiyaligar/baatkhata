"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { OWNER_TOOL_GROUPS } from "../../lib/owner-ai-tools-catalogue";
import { CloseIcon, PlusIcon } from "../components/icons";
import { OWNER_MODES, modeForKey, modeSegmentState, type OwnerChatView, type OwnerMode } from "../../lib/owner-mode";
import { themeSwitchState } from "../../lib/theme";
import type { OwnerChatRecord } from "../../lib/owner-ai-chats";

/** Normal | Chat pill. One tab stop (roving tabindex), arrows switch, selected segment is raised. */
export function ModeToggle({ mode, onChange, compact = false }: { mode: OwnerMode; onChange: (mode: OwnerMode) => void; compact?: boolean }) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const next = modeForKey(mode, event.key);
    if (!next) return;
    event.preventDefault();
    onChange(next);
    refs.current[next]?.focus();
  }

  return (
    <div className={`od-mode-toggle od-chat-ui${compact ? " is-compact" : ""}`} role="radiogroup" aria-label="Desk mode" onKeyDown={onKeyDown}>
      {OWNER_MODES.map((item) => {
        const state = modeSegmentState(mode, item.id);
        return (
        <button
          key={item.id}
          ref={(node) => {
            refs.current[item.id] = node;
          }}
          type="button"
          role="radio"
          aria-checked={state.selected}
          tabIndex={state.tabIndex}
          className="od-mode-segment od-chat-ui"
          data-selected={state.dataSelected}
          onClick={() => onChange(item.id)}
        >
          {item.label}
        </button>
        );
      })}
    </div>
  );
}

/** Compact theme icon button (one icon in both states). aria-pressed is true while the dark theme is on. */
export function ThemeSwitch({ dark, onToggle }: { dark: boolean; onToggle: () => void }) {
  const state = themeSwitchState(dark);
  return (
    <button type="button" className="od-theme-switch od-chat-ui" aria-label={state.label} aria-pressed={state.pressed} title={state.label} onClick={onToggle}>
      <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" focusable="false">
        <path d="M13.2 9.6A5.4 5.4 0 0 1 6.4 2.8a5.4 5.4 0 1 0 6.8 6.8Z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
      </svg>
    </button>
  );
}

/** Normal | Chat pill with the theme switch right beside it. */
export function ModeToggleRow({ mode, onChange, dark, onToggleTheme, compact = false }: { mode: OwnerMode; onChange: (mode: OwnerMode) => void; dark: boolean; onToggleTheme: () => void; compact?: boolean }) {
  return (
    <div className={`od-mode-row${compact ? " is-compact" : ""}`}>
      <ModeToggle mode={mode} onChange={onChange} compact={compact} />
      <ThemeSwitch dark={dark} onToggle={onToggleTheme} />
    </div>
  );
}

const CHAT_MENU: { view: OwnerChatView; label: string; icon: string }[] = [
  { view: "tools", label: "Tools", icon: "M4 4h8v3H4zM4 9h8v3H4z" },
  { view: "context", label: "Context", icon: "M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11ZM8 7v4M8 5v.1" },
  { view: "scheduled", label: "Scheduled", icon: "M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11ZM8 5v3.2l2 1.3" },
  { view: "connectors", label: "Connectors", icon: "M6 2.5v3M10 2.5v3M4.5 5.5h7v2.2a3.5 3.5 0 0 1-7 0ZM8 11.2v2.3" },
];

const TOOL_ICON_PATHS: Record<string, string> = {
  reports: "M3 13V8M7 13V3.5M11 13V6M2.5 13.5h11",
  stock: "M2.5 5.5 8 3l5.5 2.5v5L8 13l-5.5-2.5zM2.5 5.5 8 8l5.5-2.5M8 8v5",
  udhaar: "M4 2.5h8v11H4zM6.5 6h3M6.5 9h3",
  payables: "M2.5 4.5h11v7h-11zM2.5 7h11M10.5 9.5h1.5",
  pricing: "M8.5 2.5h5v5l-6 6-5-5zM11 5v.1",
  brief: "M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11ZM8 5v3.2l2 1.3",
};

function MenuIcon({ path }: { path: string }) {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" focusable="false">
      <path d={path} fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Chat mode sidebar body: New chat, Tools, Context, Scheduled, Connectors, then Recent chats. */
export function ChatSidebarNav({
  view,
  busy,
  chats,
  chatsLoaded,
  activeChatId,
  canNewChat,
  onView,
  onNewChat,
  onOpenChat,
  onDeleteChat,
}: {
  view: OwnerChatView;
  busy: boolean;
  chats: OwnerChatRecord[];
  chatsLoaded: boolean;
  activeChatId: string | null;
  canNewChat: boolean;
  onView: (view: OwnerChatView) => void;
  onNewChat: () => void;
  onOpenChat: (id: string) => void;
  onDeleteChat: (id: string) => void;
}) {
  return (
    <nav className="od-chat-nav" aria-label="Chat">
      <button type="button" className="od-chat-menu-item od-chat-new od-chat-ui" disabled={!canNewChat} onClick={onNewChat}>
        <span className="od-chat-menu-icon" aria-hidden="true">
          <PlusIcon size={15} />
        </span>
        <span className="od-nav-label">New chat</span>
      </button>
      {CHAT_MENU.map((item) => (
        <button
          key={item.view}
          type="button"
          className="od-chat-menu-item od-chat-ui"
          aria-current={view === item.view ? "page" : undefined}
          data-active={view === item.view ? "true" : "false"}
          onClick={() => onView(item.view)}
        >
          <span className="od-chat-menu-icon" aria-hidden="true">
            <MenuIcon path={item.icon} />
          </span>
          <span className="od-nav-label">{item.label}</span>
        </button>
      ))}
      <p className="od-nav-area-label od-chat-recent-label" id="od-chat-recent-label">
        <span className="od-nav-label">Recent chats</span>
      </p>
      {!chatsLoaded ? (
        <ul className="od-chat-recent" aria-labelledby="od-chat-recent-label" aria-busy="true">
          {[72, 58, 84, 64].map((width, index) => (
            <li key={index} className="od-chat-skeleton" aria-hidden="true" style={{ width: `${width}%` }} />
          ))}
        </ul>
      ) : chats.length === 0 ? (
        <p className="hint od-chat-recent-empty">No chats yet. Ask Owner AI something.</p>
      ) : (
        <ul className="od-chat-recent" aria-labelledby="od-chat-recent-label">
          {chats.map((chat) => (
            <li key={chat.id} className="od-chat-recent-row" data-active={chat.id === activeChatId ? "true" : "false"}>
              <button
                type="button"
                className="od-chat-recent-open od-chat-ui"
                disabled={busy}
                aria-current={chat.id === activeChatId && view === "chat" ? "page" : undefined}
                title={chat.title}
                onClick={() => onOpenChat(chat.id)}
              >
                {chat.title}
              </button>
              <button
                type="button"
                className="od-chat-recent-delete od-chat-ui"
                disabled={busy}
                aria-label={`Delete chat: ${chat.title}`}
                title="Delete chat"
                onClick={() => onDeleteChat(chat.id)}
              >
                <span aria-hidden="true">
                  <CloseIcon size={12} />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </nav>
  );
}

/** What the Owner AI can do. Cards come from lib/owner-ai-tools-catalogue.ts (checked against the tool registry in tests). */
export function ToolsPanel({ busy, onStart }: { busy: boolean; onStart: (prompt: string) => void }) {
  return (
    <section className="panel od-chat-panel" aria-labelledby="od-chat-tools-title">
      <div className="section-head od-section-head">
        <div>
          <h2 id="od-chat-tools-title">Tools</h2>
          <p className="hint">What Owner AI can do. Anything that changes data asks you to confirm first.</p>
        </div>
      </div>
      <ul className="od-chat-tool-list">
        {OWNER_TOOL_GROUPS.map((group) => (
          <li key={group.id} className="od-chat-tool-row">
            <span className="od-list-icon" aria-hidden="true">
              <MenuIcon path={TOOL_ICON_PATHS[group.id] ?? TOOL_ICON_PATHS.reports} />
            </span>
            <div className="od-chat-tool-text">
              <h3>{group.label}</h3>
              <p>{group.description}</p>
              <button type="button" className="od-chat-tool-example od-chat-ui" disabled={busy} onClick={() => onStart(group.example)}>
                Try: &ldquo;{group.example}&rdquo;
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

export type ChatContextInput = {
  shopId: string | null;
  shopName: string | null;
  language: string | null;
  skuCount: number;
  vendorCount: number;
  stockAlerts: number;
  channelLabel: string;
  channelReady: boolean;
  /** The shop UPI ID is empty or the default placeholder. */
  upiMissing?: boolean;
};

type MoneyView = { customers: number | null; owedPaise: number | null; vendorsOwed: number | null; payablesPaise: number | null };

function rupees(paise: number | null): string {
  if (paise === null) return "unavailable";
  return `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

/** Read-only summary of what Owner AI can see. */
export function ContextPanel({ info }: { info: ChatContextInput }) {
  const [money, setMoney] = useState<MoneyView | null>(null);
  const shopId = info.shopId;

  useEffect(() => {
    if (!shopId) return;
    let live = true;
    const q = `shop_id=${encodeURIComponent(shopId)}&limit=1&offset=0`;
    const pick = (url: string) =>
      fetch(url, { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .catch(() => null);
    void Promise.all([pick(`/api/owner/udhaar?${q}`), pick(`/api/owner/vendor-payables?${q}`)]).then(([udhaar, payables]) => {
      if (!live) return;
      const totals = payables?.shop_totals;
      setMoney({
        customers: typeof udhaar?.total === "number" ? udhaar.total : null,
        owedPaise: typeof udhaar?.total_outstanding_paise === "number" ? udhaar.total_outstanding_paise : null,
        vendorsOwed: typeof totals?.vendors_owed === "number" ? totals.vendors_owed : null,
        payablesPaise: typeof totals?.total_outstanding_paise === "number" ? totals.total_outstanding_paise : null,
      });
    });
    return () => {
      live = false;
    };
  }, [shopId]);

  const rows: [string, string][] = [
    ["Shop", info.shopName ?? "Unnamed shop"],
    ["Reply language", info.language ?? "Mirrors the language you write in"],
    ["Active SKUs", String(info.skuCount)],
    ["Vendors", String(info.vendorCount)],
    ["Stock alerts", info.stockAlerts === 0 ? "None" : String(info.stockAlerts)],
    [
      "Udhaar",
      money === null
        ? "Loading…"
        : money.customers === null
          ? "unavailable"
          : `${money.customers} customer${money.customers === 1 ? "" : "s"} owe ${rupees(money.owedPaise)}`,
    ],
    [
      "Vendor payables",
      money === null
        ? "Loading…"
        : money.vendorsOwed === null
          ? "unavailable"
          : `${money.vendorsOwed} vendor${money.vendorsOwed === 1 ? "" : "s"} owed ${rupees(money.payablesPaise)}`,
    ],
    ["Channel", `${info.channelLabel}${info.channelReady ? "" : " (not fully set up)"}`],
    ["Shop UPI ID", info.upiMissing ? "Not set. UPI payments cannot reach you. Set it on the Channels tab." : "Set"],
  ];

  return (
    <section className="panel od-chat-panel" aria-labelledby="od-chat-context-title">
      <div className="section-head od-section-head">
        <div>
          <h2 id="od-chat-context-title">Context</h2>
          <p className="hint">What Owner AI can see right now. Read only. Pinned prompts live in the chat composer.</p>
        </div>
      </div>
      <dl className="od-chat-context-list">
        {rows.map(([label, value]) => (
          <div key={label} className="od-chat-context-row">
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

type BriefLite = {
  enabled: boolean;
  send_time: string;
  channel: string;
  telegram_bot?: string;
  last_send: { brief_day: string; status: string; sent_at: string | null } | null;
};
type WarmLite = { enabled: boolean; keep_warm: string; next_keep_warm_at: string | null };

/** Read-only schedule status. Editing happens in Normal mode, Channels. */
export function ScheduledPanel({ shopId, onEditInNormal }: { shopId: string | null; onEditInNormal: () => void }) {
  const [brief, setBrief] = useState<BriefLite | null>(null);
  const [warm, setWarm] = useState<WarmLite | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!shopId) return;
    let live = true;
    const get = (url: string) =>
      fetch(url, { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .catch(() => null);
    void Promise.all([
      get(`/api/owner/daily-brief?shop_id=${encodeURIComponent(shopId)}`),
      get("/api/owner/warmup-status"),
    ]).then(([b, w]) => {
      if (!live) return;
      setBrief(b as BriefLite | null);
      setWarm(w as WarmLite | null);
      setDone(true);
    });
    return () => {
      live = false;
    };
  }, [shopId]);

  const channel = brief?.channel === "telegram" ? (brief.telegram_bot === "owner" ? "Telegram (owner bot)" : "Telegram (customer bot)") : brief?.channel === "whatsapp" ? "WhatsApp" : "no channel";
  const last = brief?.last_send;

  return (
    <section className="panel od-chat-panel" aria-labelledby="od-chat-scheduled-title">
      <div className="section-head od-section-head">
        <div>
          <h2 id="od-chat-scheduled-title">Scheduled</h2>
          <p className="hint">Things that run on their own.</p>
        </div>
      </div>
      {!done ? (
        <div className="od-chat-skeleton-block" aria-busy="true" aria-label="Loading schedule">
          <span className="od-chat-skeleton" style={{ width: "70%" }} />
          <span className="od-chat-skeleton" style={{ width: "55%" }} />
        </div>
      ) : (
        <dl className="od-chat-context-list">
          <div className="od-chat-context-row">
            <dt>Daily brief</dt>
            <dd>{brief ? (brief.enabled ? `On, ${brief.send_time} India time, to ${channel}` : "Off") : "unavailable"}</dd>
          </div>
          <div className="od-chat-context-row">
            <dt>Last brief sent</dt>
            <dd>
              {!brief
                ? "unavailable"
                : last
                  ? `${last.brief_day}, ${last.status}${last.sent_at ? ` at ${new Date(last.sent_at).toLocaleString()}` : ""}`
                  : "Not sent yet"}
            </dd>
          </div>
          <div className="od-chat-context-row">
            <dt>Udhaar reminders</dt>
            <dd>Only when you send them. Nothing goes out automatically.</dd>
          </div>
          <div className="od-chat-context-row">
            <dt>Keep warm</dt>
            <dd>
              {!warm
                ? "unavailable"
                : warm.enabled
                  ? `On (${warm.keep_warm})${warm.next_keep_warm_at ? `, next ${new Date(warm.next_keep_warm_at).toLocaleTimeString()}` : ""}`
                  : "Off"}
            </dd>
          </div>
        </dl>
      )}
      <p className="hint">
        To change these, switch to{" "}
        <button type="button" className="od-chat-link od-chat-ui" onClick={onEditInNormal}>
          Normal mode, Channels
        </button>
        .
      </p>
    </section>
  );
}
