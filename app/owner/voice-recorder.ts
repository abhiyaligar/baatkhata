/** Browser voice recording helpers for the owner chat composer. */

/** Whisper on SIE takes webm, m4a/mp4, ogg, wav and mp3. Prefer opus in webm, fall back to mp4. */
export const VOICE_MIME_CANDIDATES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"] as const;

/** Keeps a note small (about 1 MB as opus) and well inside upload and Whisper limits. */
export const VOICE_MAX_MS = 120_000;

export function pickVoiceMime(isSupported: (mime: string) => boolean): string | null {
  for (const mime of VOICE_MIME_CANDIDATES) if (isSupported(mime)) return mime;
  return null;
}

export function voiceFileName(mime: string): string {
  const base = mime.split(";")[0].trim().toLowerCase();
  if (base === "audio/mp4") return "voice.m4a";
  if (base === "audio/ogg") return "voice.ogg";
  return "voice.webm";
}

export function formatVoiceTimer(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

export function voiceErrorMessage(error: unknown): string {
  const name = error instanceof Error || (typeof error === "object" && error && "name" in error) ? String((error as { name?: unknown }).name) : "";
  if (name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError") {
    return "Microphone access is blocked. Allow it in your browser's site settings and try again.";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError" || name === "DevicesNotFoundError") {
    return "No microphone found. Plug one in or type your message.";
  }
  if (name === "NotReadableError") return "The microphone is in use by another app.";
  return "Could not start recording. Type your message instead.";
}

/** First image file in a paste or drop payload, or null. */
export function firstImageFile(data: { files?: ArrayLike<File> | null; items?: ArrayLike<{ kind: string; type: string; getAsFile(): File | null }> | null } | null | undefined): File | null {
  if (!data) return null;
  for (const file of Array.from(data.files ?? [])) if (file.type.startsWith("image/")) return file;
  for (const item of Array.from(data.items ?? [])) {
    if (item.kind === "file" && item.type.startsWith("image/")) {
      const file = item.getAsFile();
      if (file) return file;
    }
  }
  return null;
}
