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

export function Thread({
  messages,
  emptyLabel = "What would you like to order today?",
  skuOptions = [],
  hideEmpty = false,
  onPickSku,
}: {
  messages: ThreadMessage[];
  emptyLabel?: string;
  skuOptions?: SkuOption[];
  hideEmpty?: boolean;
  onPickSku?: (option: SkuOption) => void;
}) {
  if (messages.length === 0) {
    if (hideEmpty) return null;
    return (
      <div className="bk-chat-empty">
        <span className="bk-orb" data-state="idle" aria-hidden="true" />
        <div className="bk-empty-copy">
          <p className="bk-empty-title">{emptyLabel}</p>
          <p className="hint">Tap a staple to draft a line, or type / speak / photo your list.</p>
        </div>
        {skuOptions.length > 0 ? (
          <div className="bk-sku-picks" role="group" aria-label="Popular items">
            <div className="bk-sku-picks-row">
              {skuOptions.slice(0, 8).map((option) => (
                <button
                  key={option.sku}
                  type="button"
                  className="bk-chip bk-sku-chip"
                  onClick={() => onPickSku?.(option)}
                >
                  {option.name}
                  {option.priceDisplay ? <span className="muted"> · {option.priceDisplay}</span> : null}
                </button>
              ))}
            </div>
          </div>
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
        const className = ["bk-bubble", "bubble", place, message.blocked ? "blocked" : ""].filter(Boolean).join(" ");
        return (
          <article
            key={`${message.id}-${index}`}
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
      })}
      {skuOptions.length > 0 && onPickSku ? (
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
      ) : null}
    </div>
  );
}
