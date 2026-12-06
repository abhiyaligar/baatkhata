import { thinkingLabel, usingToolsLabel, wakingUpLabel } from "./model-display";

/**
 * Owner AI composer rules while an answer is still running. Chosen over queueing: the owner's text stays in the
 * box, nothing is sent twice or out of order, and a confirm-then-act plan cannot be overtaken by a second message.
 * Send is disabled and a status line says why. After SLOW_AFTER_MS the line explains the cold model start.
 */
export const SLOW_AFTER_MS = 15_000;

export const BUSY_STATUS = thinkingLabel();
export const TOOLS_STATUS = usingToolsLabel();
export const SLOW_STATUS = wakingUpLabel();

export type ComposerState = { canSend: boolean; status: string | null };

export function composerState(input: { busy: boolean; busyForMs: number; hasContent: boolean }): ComposerState {
  if (input.busy) return { canSend: false, status: input.busyForMs >= SLOW_AFTER_MS ? SLOW_STATUS : BUSY_STATUS };
  return { canSend: input.hasContent, status: null };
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
