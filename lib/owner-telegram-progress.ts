/**
 * Live status line for the owner bot. One message is sent when the first progress event arrives, edited as the
 * stage changes and deleted when the reply goes out. Every call is best effort: a failed send, edit or delete
 * never fails the reply, and typing stays on as the fallback. Only the plain phrase from lib/owner-progress.ts
 * is shown, never tool arguments or results.
 */
import type { OwnerStatusEvent } from "./owner-progress";
import { deleteOwnerMessage, editOwnerMessage, sendOwnerMessage } from "./webhooks/telegram-owner";

export type ProgressReporter = {
  onStatus: (event: OwnerStatusEvent) => void;
  /** Waits for queued updates, then removes the status message. Never throws. */
  finish: () => Promise<void>;
};

export function createProgressReporter(chatId: string): ProgressReporter {
  let chain: Promise<void> = Promise.resolve();
  let messageId: number | null = null;
  let broken = false;
  let shown = "";

  const push = (text: string) => {
    chain = chain.then(async () => {
      if (broken || text === shown) return;
      try {
        if (messageId == null) {
          messageId = await sendOwnerMessage(chatId, text);
          shown = text;
        } else {
          await editOwnerMessage(chatId, messageId, text);
          shown = text;
        }
      } catch {
        // Stop updating after the first failure. The typing action still covers the wait.
        broken = true;
      }
    });
  };

  return {
    onStatus: (event) => {
      if (event?.text) push(event.text);
    },
    finish: async () => {
      await chain;
      const id = messageId;
      messageId = null;
      broken = true;
      if (id == null) return;
      try {
        await deleteOwnerMessage(chatId, id);
      } catch {
        // A leftover status line is harmless.
      }
    },
  };
}
