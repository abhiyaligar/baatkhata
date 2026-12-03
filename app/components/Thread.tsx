"use client";

import { htmlLang, readingDirection } from "../../lib/languages";

export type ThreadMessage = {
  id: string;
  direction: string;
  body: string;
  blocked: boolean;
  language?: string;
};

function side(direction: string): "in" | "out" | "unknown" {
  if (direction === "in" || direction === "inbound") return "in";
  if (direction === "out" || direction === "outbound") return "out";
  return "unknown";
}

export function Thread({
  messages,
  emptyLabel = "Say what you need — text, voice, or a photo of the list.",
}: {
  messages: ThreadMessage[];
  emptyLabel?: string;
}) {
  if (messages.length === 0) {
    return (
      <div className="bk-chat-empty">
        <span className="bk-orb" data-state="idle" aria-hidden="true" />
        <p className="empty">{emptyLabel}</p>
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
    </div>
  );
}
