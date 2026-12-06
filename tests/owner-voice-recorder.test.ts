import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { firstImageFile, formatVoiceTimer, pickVoiceMime, VOICE_MAX_MS, voiceErrorMessage, voiceFileName } from "../app/owner/voice-recorder";

describe("owner voice recorder helpers", () => {
  it("prefers webm opus and falls back to mp4", () => {
    expect(pickVoiceMime(() => true)).toBe("audio/webm;codecs=opus");
    expect(pickVoiceMime((m) => m === "audio/mp4")).toBe("audio/mp4");
    expect(pickVoiceMime(() => false)).toBeNull();
  });
  it("names files with an extension Whisper accepts", () => {
    expect(voiceFileName("audio/webm;codecs=opus")).toBe("voice.webm");
    expect(voiceFileName("audio/mp4")).toBe("voice.m4a");
  });
  it("formats the timer and caps duration", () => {
    expect(formatVoiceTimer(65_000)).toBe("1:05");
    expect(VOICE_MAX_MS).toBeLessThanOrEqual(180_000);
  });
  it("maps mic errors to friendly text", () => {
    expect(voiceErrorMessage({ name: "NotAllowedError" })).toMatch(/blocked/);
    expect(voiceErrorMessage({ name: "NotFoundError" })).toMatch(/No microphone/);
  });
  it("finds a pasted image and ignores text-only pastes", () => {
    const png = new File(["x"], "shot.png", { type: "image/png" });
    expect(firstImageFile({ files: [png] })).toBe(png);
    expect(firstImageFile({ files: [], items: [{ kind: "string", type: "text/plain", getAsFile: () => null }] })).toBeNull();
    expect(firstImageFile({ items: [{ kind: "file", type: "image/png", getAsFile: () => png }] })).toBe(png);
  });
  it("composer wires paste, drop and MediaRecorder", () => {
    const panels = readFileSync(join(__dirname, "..", "app/owner/panels.tsx"), "utf8");
    expect(panels).toContain("onPaste={onComposerPaste}");
    expect(panels).toContain("onDrop={onComposerDrop}");
    expect(panels).toContain("getUserMedia");
  });
});
