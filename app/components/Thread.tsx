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

function messageLang(language: string | undefined): "hi" | undefined {
  if (language === "hi" || language === "hinglish") return "hi";
  return undefined;
}

export function Thread({
  messages,
  emptyLabel = "No messages yet.",
}: {
  messages: ThreadMessage[];
  emptyLabel?: string;
}) {
  if (messages.length === 0) {
    return <p className="empty">{emptyLabel}</p>;
  }

  return (
    <div className="thread">
      {messages.map((message, index) => {
        const place = side(message.direction);
        const who = place === "in" ? "Customer" : place === "out" ? "Shop" : message.direction || "Message";
        const lang = messageLang(message.language);
        const className = ["bubble", place, message.blocked ? "blocked" : ""].filter(Boolean).join(" ");
        return (
          <article
            key={`${message.id}-${index}`}
            className={className}
            data-direction={message.direction}
            data-blocked={message.blocked ? "true" : "false"}
          >
            <header className="bubble-head">
              <span className="who">{who}</span>
              {message.blocked ? <span className="blocked-label">Blocked</span> : null}
            </header>
            <p className="body" {...(lang ? { lang } : {})}>
              {message.body}
            </p>
          </article>
        );
      })}
    </div>
  );
}
