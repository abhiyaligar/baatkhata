"use client";

import { textAfterSend } from "../../lib/owner-ai-composer";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { ArrowUpIcon, ImageIcon, MicIcon } from "./icons";

export type ComposerPart =
  | { kind: "text"; text: string }
  | { kind: "audio"; file: File }
  | { kind: "image"; file: File };

export function Composer({
  disabled,
  onSend,
  draftText,
  draftKey,
  placeholder = "What would you like to order today?",
  floating = false,
  hint = "Enter to send · Shift+Enter for a new line · one of text, voice, or photo",
  hideHint = false,
}: {
  disabled: boolean;
  onSend: (part: ComposerPart) => Promise<void>;
  draftText?: string;
  draftKey?: number;
  placeholder?: string;
  /** Catalogue-style floating card (bordered shell with toolbar). */
  floating?: boolean;
  hint?: string;
  hideHint?: boolean;
}) {
  const [text, setText] = useState("");
  const [audio, setAudio] = useState<File | null>(null);
  const [image, setImage] = useState<File | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [inFlight, setInFlight] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const lock = useRef(false);
  const audioRef = useRef<HTMLInputElement>(null);
  const imageRef = useRef<HTMLInputElement>(null);
  const toolsRef = useRef<HTMLDivElement>(null);
  const locked = disabled || inFlight;

  useEffect(() => {
    if (draftText == null || draftKey == null) return;
    setText(draftText);
    setAudio(null);
    setImage(null);
    setLocalError(null);
    if (audioRef.current) audioRef.current.value = "";
    if (imageRef.current) imageRef.current.value = "";
  }, [draftText, draftKey]);

  useEffect(() => {
    if (!toolsOpen) return;
    function onPointerDown(event: PointerEvent) {
      if (!toolsRef.current?.contains(event.target as Node)) {
        setToolsOpen(false);
      }
    }
    function onKey(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") setToolsOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [toolsOpen]);

  async function sendPart(part: ComposerPart) {
    if (lock.current || disabled) return;
    setLocalError(null);
    lock.current = true;
    setInFlight(true);
    try {
      await onSend(part);
      // Voice and photo come back as a draft to correct; keep it instead of clearing the box.
      if (part.kind === "text") setText((current) => textAfterSend({ sent: true, submitted: part.text, current }));
      setAudio(null);
      setImage(null);
      if (audioRef.current) audioRef.current.value = "";
      if (imageRef.current) imageRef.current.value = "";
    } catch {
      // Page shows the request error; keep the draft.
    } finally {
      lock.current = false;
      setInFlight(false);
    }
  }

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    if (lock.current || disabled) return;

    const textValue = text.trim();
    const selections = [textValue ? "text" : null, audio ? "audio" : null, image ? "image" : null].filter(
      (item): item is "text" | "audio" | "image" => item !== null,
    );
    if (selections.length === 0) {
      setLocalError("Say what you need, or attach a voice note / photo.");
      return;
    }
    if (selections.length !== 1) {
      setLocalError("Send one format at a time.");
      return;
    }

    const part: ComposerPart =
      selections[0] === "text"
        ? { kind: "text", text: textValue }
        : selections[0] === "audio"
          ? { kind: "audio", file: audio as File }
          : { kind: "image", file: image as File };
    await sendPart(part);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void submit();
    }
  }

  const attachment = audio?.name ?? image?.name ?? null;

  return (
    <form
      className={`bk-composer${floating ? " bk-composer-floating" : ""}`}
      aria-label="Chat composer"
      onSubmit={(event) => {
        void submit(event);
      }}
    >
      {attachment ? (
        <div className="bk-composer-attach">
          <span className="bk-chip">{audio ? "Audio" : "Image"} · {attachment}</span>
          <button
            type="button"
            className="bk-btn"
            disabled={locked}
            onClick={() => {
              setAudio(null);
              setImage(null);
              if (audioRef.current) audioRef.current.value = "";
              if (imageRef.current) imageRef.current.value = "";
            }}
          >
            Clear
          </button>
        </div>
      ) : null}
      <div className={`bk-composer-bar${locked ? " is-disabled" : ""}`}>
        <textarea
          name="text"
          lang="hi"
          rows={1}
          value={text}
          disabled={locked || Boolean(audio || image)}
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="off"
          placeholder={placeholder}
          onChange={(event) => {
            setText(event.target.value);
            setLocalError(null);
          }}
          onKeyDown={onKeyDown}
        />
        <div className="bk-composer-actions">
          <input
            ref={audioRef}
            name="audio"
            type="file"
            accept="audio/*,.wav,.mp3,.m4a,.ogg,.webm"
            disabled={locked || Boolean(text.trim() || image)}
            className="bk-file-hidden"
            aria-label="Attach audio"
            onChange={(event) => {
              setAudio(event.target.files?.[0] ?? null);
              setImage(null);
              setText("");
              setLocalError(null);
              setToolsOpen(false);
            }}
          />
          <input
            ref={imageRef}
            name="image"
            type="file"
            accept="image/*,.jpg,.jpeg,.png,.webp,.heic"
            disabled={locked || Boolean(text.trim() || audio)}
            className="bk-file-hidden"
            aria-label="Attach image"
            onChange={(event) => {
              setImage(event.target.files?.[0] ?? null);
              setAudio(null);
              setText("");
              setLocalError(null);
              setToolsOpen(false);
            }}
          />
          <div
            ref={toolsRef}
            className={`bk-composer-more${toolsOpen ? " is-open" : ""}`}
            onMouseEnter={() => setToolsOpen(true)}
            onMouseLeave={() => setToolsOpen(false)}
          >
            <button
              type="button"
              className="bk-composer-more-trigger"
              disabled={locked}
              aria-label="More composer tools"
              aria-expanded={toolsOpen}
              aria-haspopup="menu"
              title="More"
              onClick={() => setToolsOpen((open) => !open)}
            >
              <span aria-hidden="true">+</span>
            </button>
            <div className="bk-composer-more-menu" role="menu" aria-label="Composer tools">
              <button
                type="button"
                className="bk-composer-tool"
                role="menuitem"
                disabled={locked || Boolean(text.trim() || image)}
                aria-label="Attach voice note"
                title="Voice"
                onClick={() => {
                  audioRef.current?.click();
                  setToolsOpen(false);
                }}
              >
                <span className="bk-composer-tool-icon" aria-hidden="true">
                  <MicIcon />
                </span>
                <span className="bk-composer-tool-label">Voice</span>
              </button>
              <button
                type="button"
                className="bk-composer-tool"
                role="menuitem"
                disabled={locked || Boolean(text.trim() || audio)}
                aria-label="Attach list photo"
                title="Photo"
                onClick={() => {
                  imageRef.current?.click();
                  setToolsOpen(false);
                }}
              >
                <span className="bk-composer-tool-icon" aria-hidden="true">
                  <ImageIcon />
                </span>
                <span className="bk-composer-tool-label">Photo</span>
              </button>
            </div>
          </div>
          <button
            type="submit"
            className="bk-btn bk-btn-primary bk-send"
            disabled={locked}
            aria-label={inFlight ? "Sending" : "Send"}
            title={inFlight ? "Sending…" : "Send"}
          >
            <span className="bk-send-arrow" aria-hidden="true">
              {inFlight ? "…" : <ArrowUpIcon size={16} />}
            </span>
          </button>
        </div>
      </div>
      {!hideHint && hint ? <p className="hint bk-composer-hint">{hint}</p> : null}
      {localError ? (
        <p className="error" role="alert">
          {localError}
        </p>
      ) : null}
    </form>
  );
}
