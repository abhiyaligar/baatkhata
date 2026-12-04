/**
 * Owner AI voice notes — reuse Counter talk/whisper path (readInbound → Whisper).
 * Additive module so ops / vision PRs can land without rewriting transcription.
 */
import { readInbound, type MediaFile } from "./agent/read";

export type OwnerVoiceTranscript = {
  transcript: string;
  upload_path: string | null;
  format: "voice";
};

/** Transcribe an Owner AI voice note with the same Whisper path Counter uses. */
export async function transcribeOwnerVoiceNote(audio: MediaFile): Promise<OwnerVoiceTranscript> {
  const read = await readInbound({ audio });
  const transcript = read.text.trim();
  if (!transcript) {
    throw Object.assign(new Error("Voice note came back empty. Try again or type the question."), {
      status: 400,
    });
  }
  return {
    transcript,
    upload_path: read.uploadPath,
    format: "voice",
  };
}
