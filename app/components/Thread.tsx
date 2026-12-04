"use client";

import { htmlLang, readingDirection } from "../../lib/languages";

export type ThreadMessage = {
  id: string;
  direction: string;
  body: string;
  blocked: boolean;
  language?: string;
};

export type SkuOption = {
  sku: string;
  name: string;
  priceDisplay?: string;
};

function side(direction: string): "in" | "out" | "unknown" {
  if (direction === "in" || direction === "inbound") return "in";
  if (direction === "out" || direction === "outbound") return "out";
  return "unknown";
}

export function SuggestionChips({
  options,
  onPick,
  prefix = "",
  label = "Suggestions",
}: {
  options: SkuOption[];
  onPick?: (option: SkuOption) => void;
  prefix?: string;
  label?: string;
}) {
  if (options.length === 0) return null;
  return (
    <div className="bk-sku-picks" role="group" aria-label={label}>
      <div className="bk-sku-picks-row">
        {options.map((option) => (
          <button
            key={`${prefix}${option.sku}`}
            type="button"
            className="bk-chip bk-sku-chip"
            onClick={() => onPick?.(option)}
          >
            {prefix ? `${prefix}${option.name}` : option.name}
            {!prefix && option.priceDisplay ? <span className="muted"> · {option.priceDisplay}</span> : null}
          </button>
        ))}
      </div>
    </div>
  );
}

export function Thread({
  messages,
  emptyLabel = "What would you like to order today?",
  emptyHint = "Type, speak, or photo a list — or tap a staple below.",
  skuOptions = [],
  hideEmpty = false,
  hideChips = false,
  onPickSku,
}: {
  messages: ThreadMessage[];
  emptyLabel?: string;
  emptyHint?: string;
  skuOptions?: SkuOption[];
  hideEmpty?: boolean;
  /** When true, empty hero omits chips (page places them under the composer). */
  hideChips?: boolean;
  onPickSku?: (option: SkuOption) => void;
}) {
  if (messages.length === 0) {
    if (hideEmpty) return null;
    return (
      <div className="bk-chat-empty">
        <div className="bk-empty-orb" aria-hidden="true">
          ✦
        </div>
        <div className="bk-empty-copy">
          <h2 className="bk-empty-title">{emptyLabel}</h2>
          <p className="hint bk-empty-hint">{emptyHint}</p>
        </div>
        {!hideChips && skuOptions.length > 0 ? (
          <SuggestionChips options={skuOptions.slice(0, 8)} onPick={onPickSku} label="Popular items" />
        ) : null}
      </div>
    );
  }

  return (
    <div className="bk-chat-thread thread" role="log" aria-live="polite">
      {messages.map((message, index) => {
        const place = side(message.direction);
        const who = place === "in" ? "You" : place === "out" ? "BaatKhata" : message.direction || "Message";
        const lang = htmlLang(message.language);
        const dir = readingDirection(message.body);
        const isAssistant = place === "out";
        const className = ["bk-bubble", "bubble", place, message.blocked ? "blocked" : ""].filter(Boolean).join(" ");
        const bubble = (
          <article
            className={className}
            data-direction={message.direction}
            data-blocked={message.blocked ? "true" : "false"}
            style={{ animationDelay: `${Math.min(index, 8) * 35}ms` }}
          >
            <header className="bk-bubble-head bubble-head">
              <span className="who">{who}</span>
              {message.blocked ? <span className="blocked-label">Blocked</span> : null}
            </header>
            <p className="body" {...(lang ? { lang } : {})} {...(dir ? { dir } : {})}>
              {message.body}
            </p>
          </article>
        );
        if (!isAssistant) {
          return (
            <div key={`${message.id}-${index}`} className="bk-user-row">
              {bubble}
            </div>
          );
        }
        const chipsUnder =
          index === messages.length - 1 && skuOptions.length > 0 && onPickSku ? (
            <div className="bk-sku-picks bk-sku-picks-inline" role="group" aria-label="Add more items">
              <div className="bk-sku-picks-row">
                {skuOptions.slice(0, 6).map((option) => (
                  <button
                    key={`inline-${option.sku}`}
                    type="button"
                    className="bk-chip bk-sku-chip"
                    onClick={() => onPickSku(option)}
                  >
                    + {option.name}
                  </button>
                ))}
              </div>
            </div>
          ) : null;
        return (
          <div key={`${message.id}-${index}`} className="bk-assistant-row">
            <div className="bk-assistant-avatar" aria-hidden="true">
              ✦
            </div>
            <div className="bk-assistant-stack">
              {bubble}
              {chipsUnder}
            </div>
          </div>
        );
      })}
      {skuOptions.length > 0 && onPickSku && side(messages[messages.length - 1]?.direction ?? "") !== "out" ? (
        <div className="bk-sku-picks bk-sku-picks-inline" role="group" aria-label="Add more items">
          <div className="bk-sku-picks-row">
            {skuOptions.slice(0, 6).map((option) => (
              <button
                key={`inline-tail-${option.sku}`}
                type="button"
                className="bk-chip bk-sku-chip"
                onClick={() => onPickSku(option)}
              >
                + {option.name}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
