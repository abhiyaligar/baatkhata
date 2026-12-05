"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import {
  filterCommandItems,
  groupCommandItems,
  type CommandItemBase,
} from "../../lib/command-palette";

export type CommandItem = CommandItemBase & {
  action: () => void;
};

type CommandPaletteProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: CommandItem[];
  placeholder?: string;
  title?: string;
  /** When false, Ctrl/Cmd+K is ignored (e.g. before unlock). */
  enabled?: boolean;
  shortcutLabel?: string;
  /** Gemini-like full search overlay (Owner desk). */
  variant?: "default" | "overlay";
};

export { filterCommandItems, fuzzyScore } from "../../lib/command-palette";

export function CommandPalette({
  open,
  onOpenChange,
  items,
  placeholder = "Search tabs, SKUs, restock…",
  title = "Owner command",
  enabled = true,
  shortcutLabel,
  variant = "default",
}: CommandPaletteProps) {
  const listId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  const filtered = useMemo(() => filterCommandItems(items, query), [items, query]);
  const groups = useMemo(() => groupCommandItems(filtered), [filtered]);
  const flat = filtered;

  const close = useCallback(() => onOpenChange(false), [onOpenChange]);

  const runItem = useCallback(
    (item: CommandItem | undefined) => {
      if (!item || item.disabled) return;
      close();
      window.requestAnimationFrame(() => item.action());
    },
    [close],
  );

  useEffect(() => {
    if (!enabled) {
      if (open) onOpenChange(false);
      return;
    }
    function onKey(event: KeyboardEvent) {
      const isMod = event.metaKey || event.ctrlKey;
      if (isMod && (event.key === "k" || event.key === "K")) {
        event.preventDefault();
        onOpenChange(!open);
        return;
      }
      if (!open) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [enabled, open, onOpenChange, close]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setActiveIndex(0);
      return;
    }
    setActiveIndex(0);
    const frame = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  useEffect(() => {
    setActiveIndex((prev) => {
      if (flat.length === 0) return 0;
      return Math.min(prev, flat.length - 1);
    });
  }, [flat.length]);

  function onInputKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!flat.length) return;
      setActiveIndex((prev) => (prev + 1) % flat.length);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!flat.length) return;
      setActiveIndex((prev) => (prev - 1 + flat.length) % flat.length);
      return;
    }
    if (event.key === "Home") {
      event.preventDefault();
      setActiveIndex(0);
      return;
    }
    if (event.key === "End") {
      event.preventDefault();
      if (flat.length) setActiveIndex(flat.length - 1);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      runItem(flat[activeIndex]);
    }
  }

  const modHint =
    shortcutLabel ??
    (typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform) ? "Cmd K" : "Ctrl K");

  if (!open) return null;

  let runningIndex = -1;

  const overlay = variant === "overlay";

  return (
    <div className={`bk-cmdk${overlay ? " is-overlay" : ""}`} role="presentation">
      <button type="button" className="bk-cmdk-scrim" aria-label="Close search" onClick={close} />
      <div
        className="bk-cmdk-panel"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onMouseDown={(event) => event.stopPropagation()}
      >
        {overlay ? <p className="bk-cmdk-overlay-title">{title}</p> : null}
        <div className="bk-cmdk-input-row">
          <span className="bk-cmdk-search-icon" aria-hidden="true">
            ⌕
          </span>
          <input
            ref={inputRef}
            className="bk-cmdk-input"
            type="search"
            value={query}
            placeholder={placeholder}
            aria-autocomplete="list"
            aria-controls={listId}
            aria-activedescendant={flat[activeIndex] ? `${listId}-${flat[activeIndex]!.id}` : undefined}
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={onInputKeyDown}
          />
          <kbd className="bk-cmdk-kbd">Esc</kbd>
        </div>
        <div className="bk-cmdk-list" id={listId} role="listbox" aria-label={title}>
          {groups.length === 0 ? (
            <p className="bk-cmdk-empty">No matches.</p>
          ) : (
            groups.map((group) => (
              <div key={group.group} className="bk-cmdk-group" role="group" aria-label={group.group}>
                <p className="bk-cmdk-group-label">{group.group}</p>
                {group.items.map((item) => {
                  runningIndex += 1;
                  const index = runningIndex;
                  const active = index === activeIndex;
                  return (
                    <button
                      key={item.id}
                      id={`${listId}-${item.id}`}
                      type="button"
                      role="option"
                      aria-selected={active}
                      disabled={item.disabled}
                      className={`bk-cmdk-item${active ? " is-active" : ""}`}
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => runItem(item)}
                    >
                      <span className="bk-cmdk-item-label">{item.label}</span>
                      {item.hint ? <span className="bk-cmdk-item-hint">{item.hint}</span> : null}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>
        <div className="bk-cmdk-footer">
          <span>
            <kbd className="bk-cmdk-kbd">↑↓</kbd> move
          </span>
          <span>
            <kbd className="bk-cmdk-kbd">↵</kbd> open
          </span>
          <span>
            <kbd className="bk-cmdk-kbd">{modHint}</kbd> toggle
          </span>
        </div>
      </div>
    </div>
  );
}
