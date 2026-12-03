"use client";

/** Quiet in-chat status lines while the agent works (replaces side Live Plan). */
export function ChatThinking({
  statuses,
  running,
}: {
  statuses: string[];
  running: boolean;
}) {
  if (!running || statuses.length === 0) return null;

  return (
    <div className="bk-chat-thinking" role="status" aria-live="polite" aria-label="Thinking">
      {statuses.map((text, index) => {
        const active = index === statuses.length - 1;
        return (
          <p
            key={`${index}-${text}`}
            className={["bk-thinking-line", active ? "bk-thinking-line-active" : "bk-thinking-line-done"]
              .filter(Boolean)
              .join(" ")}
            style={{ animationDelay: `${Math.min(index, 6) * 40}ms` }}
          >
            {text}
          </p>
        );
      })}
    </div>
  );
}
