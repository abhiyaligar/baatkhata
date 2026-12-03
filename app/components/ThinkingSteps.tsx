"use client";

import {
  ITEMS_STATUS,
  MATCHING_STATUS,
  READING_STATUS,
  REPLY_STATUS,
  STILL_READING_STATUS,
} from "../../lib/inbound-stream";

export const THINKING_STEPS = [
  { id: "read", label: "Read the list", match: [READING_STATUS, STILL_READING_STATUS] },
  { id: "items", label: "Pull out the items", match: [ITEMS_STATUS] },
  { id: "match", label: "Match the shelf", match: [MATCHING_STATUS] },
  { id: "reply", label: "Write the reply", match: [REPLY_STATUS] },
] as const;

export function stepIndexForStatus(status: string | null): number {
  if (!status) return -1;
  const idx = THINKING_STEPS.findIndex((step) =>
    step.match.some((text) => status === text || status.startsWith(text.slice(0, 12))),
  );
  return idx;
}

export function ThinkingSteps({
  activeStatus,
  running,
}: {
  activeStatus: string | null;
  running: boolean;
}) {
  const active = stepIndexForStatus(activeStatus);
  const finished = !running && active >= THINKING_STEPS.length - 1 && Boolean(activeStatus);

  return (
    <div className="bk-think" role="status" aria-live="polite" aria-label="Agent plan">
      <header className="bk-think-head">
        <span className="bk-orb" aria-hidden="true" data-state={running ? "thinking" : "idle"} />
        <div>
          <p className="bk-think-title">{running ? "Working the list" : "Live plan"}</p>
          <p className="bk-think-sub">{activeStatus ?? "Ready — send a list and watch each step."}</p>
        </div>
      </header>
      <ol className="bk-think-steps">
        {THINKING_STEPS.map((step, index) => {
          let state: "done" | "active" | "pending" | "idle" = "idle";
          if (running || active >= 0) {
            if (index < active) state = "done";
            else if (index === active) state = running ? "active" : "done";
            else state = "pending";
          }
          if (finished) state = "done";
          return (
            <li key={step.id} className={`bk-think-step bk-think-${state}`} style={{ animationDelay: `${index * 60}ms` }}>
              <span className="bk-think-marker" aria-hidden="true">
                {state === "done" ? "✓" : state === "active" ? "●" : index + 1}
              </span>
              <span className="bk-think-label">{step.label}</span>
              {state === "active" ? <span className="bk-think-pulse" aria-hidden="true" /> : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
