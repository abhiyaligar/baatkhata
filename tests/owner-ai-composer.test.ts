import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BUSY_STATUS, SLOW_AFTER_MS, SLOW_STATUS, composerState, shouldClearComposer } from "../lib/owner-ai-composer";

describe("Owner AI composer while busy", () => {
  it("idle with text can send, empty cannot", () => {
    expect(composerState({ busy: false, busyForMs: 0, hasContent: true })).toEqual({ canSend: true, status: null });
    expect(composerState({ busy: false, busyForMs: 0, hasContent: false })).toEqual({ canSend: false, status: null });
  });

  it("busy disables send and says why", () => {
    expect(composerState({ busy: true, busyForMs: 2000, hasContent: true })).toEqual({ canSend: false, status: BUSY_STATUS });
  });

  it("busy past 15s explains the cold model start", () => {
    expect(composerState({ busy: true, busyForMs: SLOW_AFTER_MS, hasContent: true }).status).toBe(SLOW_STATUS);
    expect(composerState({ busy: true, busyForMs: SLOW_AFTER_MS - 1, hasContent: true }).status).toBe(BUSY_STATUS);
  });

  it("clears the text only when the message was sent", () => {
    expect(shouldClearComposer(true)).toBe(true);
    expect(shouldClearComposer(false)).toBe(false);
    expect(shouldClearComposer(undefined)).toBe(false);
  });

  it("the page no longer throws 'busy' from the assistant path and the panel guards Enter", () => {
    const page = readFileSync(join(process.cwd(), "app/owner/page.tsx"), "utf8");
    const start = page.indexOf("async function postAssistant");
    const end = page.indexOf("async function sendAssistant");
    expect(page.slice(start, end)).not.toMatch(/Owner desk is busy/);
    const panels = readFileSync(join(process.cwd(), "app/owner/panels.tsx"), "utf8");
    expect(panels).toMatch(/if \(busy\) return;/);
    expect(panels).toMatch(/shouldClearComposer/);
  });
});
