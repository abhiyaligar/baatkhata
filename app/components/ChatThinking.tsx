"use client";

/** Quiet in-chat status lines while the agent works (replaces side Live Plan). */
export function ChatThinking({
  statuses,
  running,
  elapsedSec = 0,
  onCancel,
}: {
  statuses: string[];
  running: boolean;
  /** Seconds since the message was sent. */
  elapsedSec?: number;
  onCancel?: () => void;
}) {
  if (!running || statuses.length === 0) return null;
  const slow =
    elapsedSec >= 20
      ? `Taking too long (${elapsedSec}s). Cancel and try again, or type it again.`
      : elapsedSec >= 8
        ? `Still working, ${elapsedSec}s so far…`
        : null;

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
      {slow ? <p className="bk-thinking-line bk-thinking-line-active">{slow}</p> : null}
      {onCancel ? (
        <button type="button" className="bk-chip" onClick={onCancel}>
          Cancel
        </button>
      ) : null}
    </div>
  );
}
