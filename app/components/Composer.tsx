"use client";

import { useRef, useState, type FormEvent } from "react";

export type ComposerPart =
  | { kind: "text"; text: string }
  | { kind: "audio"; file: File }
  | { kind: "image"; file: File };

export function Composer({
  disabled,
  onSend,
}: {
  disabled: boolean;
  onSend: (part: ComposerPart) => Promise<void>;
}) {
  const [text, setText] = useState("");
  const [audio, setAudio] = useState<File | null>(null);
  const [image, setImage] = useState<File | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [inFlight, setInFlight] = useState(false);
  const lock = useRef(false);
  const locked = disabled || inFlight;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current || disabled) return;

    const textValue = text.trim();
    const selections = [textValue ? "text" : null, audio ? "audio" : null, image ? "image" : null].filter(
      (item): item is "text" | "audio" | "image" => item !== null,
    );
    if (selections.length !== 1) {
      setLocalError("Send exactly one of text, audio, or image.");
      return;
    }

    const part: ComposerPart =
      selections[0] === "text"
        ? { kind: "text", text: textValue }
        : selections[0] === "audio"
          ? { kind: "audio", file: audio as File }
          : { kind: "image", file: image as File };

    const form = event.currentTarget;
    setLocalError(null);
    lock.current = true;
    setInFlight(true);
    try {
      await onSend(part);
      setText("");
      setAudio(null);
      setImage(null);
      form.reset();
    } catch {
      // The page shows the request error. Keep the draft so it can be sent again.
    } finally {
      lock.current = false;
      setInFlight(false);
    }
  }

  return (
      <form
        className="composer"
        aria-label="Shopping list"
        onSubmit={(event) => {
          void submit(event);
        }}
      >
      <label>
        Text
        <textarea
          name="text"
          lang="hi"
          rows={4}
          value={text}
          disabled={locked}
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="off"
          placeholder="Shopping list"
          onChange={(event) => {
            setText(event.target.value);
            setLocalError(null);
          }}
        />
      </label>
      <label>
        Audio
        <input
          name="audio"
          type="file"
          accept="audio/*,.wav,.mp3,.m4a,.ogg,.webm"
          disabled={locked}
          onChange={(event) => {
            setAudio(event.target.files?.[0] ?? null);
            setLocalError(null);
          }}
        />
      </label>
      <label>
        Image
        <input
          name="image"
          type="file"
          accept="image/*,.jpg,.jpeg,.png,.webp,.heic"
          disabled={locked}
          onChange={(event) => {
            setImage(event.target.files?.[0] ?? null);
            setLocalError(null);
          }}
        />
      </label>
      <p className="hint">Send one format at a time.</p>
      {localError ? (
        <p className="error" role="alert">
          {localError}
        </p>
      ) : null}
      <button type="submit" disabled={locked}>
        Send
      </button>
    </form>
  );
}
