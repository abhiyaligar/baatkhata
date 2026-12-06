import { thinkingLabel, wakingUpLabel } from "./model-display";

/**
 * Owner AI composer rules while an answer is still running. Chosen over queueing: the owner's text stays in the
 * box, nothing is sent twice or out of order, and a confirm-then-act plan cannot be overtaken by a second message.
 * Send is disabled and a status line says why. The line shows the live label streamed by the server (thinking,
 * the tool in plain words, or the fallback model). After SLOW_AFTER_MS with no tool running, it explains the cold
 * model start, named after the model that is working.
 */
export const SLOW_AFTER_MS = 15_000;

export const BUSY_STATUS = thinkingLabel();
export const SLOW_STATUS = wakingUpLabel();

export type ComposerState = { canSend: boolean; status: string | null };

/** Latest status event from the owner stream. */
export type LiveStatus = { text: string; model?: string; stage?: string };

export function composerState(input: {
  busy: boolean;
  busyForMs: number;
  hasContent: boolean;
  live?: LiveStatus | null;
}): ComposerState {
  if (!input.busy) return { canSend: input.hasContent, status: null };
  const live = input.live ?? null;
  // A running tool is slow because of the work, not a cold model: keep its label.
  if (input.busyForMs >= SLOW_AFTER_MS && live?.stage !== "tools") {
    return { canSend: false, status: live?.model ? wakingUpLabel(live.model) : SLOW_STATUS };
  }
  return { canSend: false, status: live?.text || BUSY_STATUS };
}

/** The composer clears only when the message was really sent. */
export function shouldClearComposer(sent: boolean | void): boolean {
  return sent === true;
}

/**
 * What the composer should hold after a send finished. Text typed while the request ran is a newer draft and stays;
 * the box clears only when it still holds exactly what was submitted.
 */
export function textAfterSend(input: { sent: boolean | void; submitted: string; current: string }): string {
  if (!shouldClearComposer(input.sent)) return input.current;
  return input.current.trim() === input.submitted.trim() ? "" : input.current;
}
