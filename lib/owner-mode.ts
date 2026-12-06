/** Owner desk mode: Normal (manual dashboard) or Chat (Owner AI only). Pure logic, no DOM. */
export type OwnerMode = "normal" | "chat";

export const OWNER_MODES: readonly { id: OwnerMode; label: string }[] = [
  { id: "normal", label: "Normal" },
  { id: "chat", label: "Chat" },
];

export const OWNER_MODE_STORAGE_KEY = "baatkhata-owner-mode";
export const OWNER_MODE_PARAM = "mode";
export const DEFAULT_OWNER_MODE: OwnerMode = "normal";

/** Views inside Chat mode. "chat" is the conversation itself. */
export type OwnerChatView = "chat" | "tools" | "context" | "scheduled" | "connectors";
export const OWNER_CHAT_VIEWS: readonly OwnerChatView[] = ["chat", "tools", "context", "scheduled", "connectors"];

export function parseOwnerMode(value: unknown): OwnerMode | null {
  return value === "chat" || value === "normal" ? value : null;
}

/** URL param wins (shared links), then the stored choice, then Normal. */
export function resolveOwnerMode(input: { param?: string | null; stored?: string | null }): OwnerMode {
  return parseOwnerMode(input.param) ?? parseOwnerMode(input.stored) ?? DEFAULT_OWNER_MODE;
}

/** Arrow keys move between the two segments (wrapping), Home and End jump to the ends. Null for other keys. */
export function modeForKey(current: OwnerMode, key: string): OwnerMode | null {
  const index = OWNER_MODES.findIndex((mode) => mode.id === current);
  const last = OWNER_MODES.length - 1;
  switch (key) {
    case "ArrowRight":
    case "ArrowDown":
      return OWNER_MODES[index >= last ? 0 : index + 1].id;
    case "ArrowLeft":
    case "ArrowUp":
      return OWNER_MODES[index <= 0 ? last : index - 1].id;
    case "Home":
      return OWNER_MODES[0].id;
    case "End":
      return OWNER_MODES[last].id;
    default:
      return null;
  }
}

/** State of one segment of the Normal | Chat pill. Exactly one segment is selected; it alone is the tab stop. */
export function modeSegmentState(current: OwnerMode, id: OwnerMode): { selected: boolean; tabIndex: 0 | -1; dataSelected: "true" | "false" } {
  const selected = current === id;
  return { selected, tabIndex: selected ? 0 : -1, dataSelected: selected ? "true" : "false" };
}

/** Search string for the URL after a mode change. Normal drops the param so the default URL stays clean. */
export function searchWithMode(search: string, mode: OwnerMode): string {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  if (mode === DEFAULT_OWNER_MODE) params.delete(OWNER_MODE_PARAM);
  else params.set(OWNER_MODE_PARAM, mode);
  const text = params.toString();
  return text ? `?${text}` : "";
}

export function readStoredMode(storage: Pick<Storage, "getItem"> | null | undefined): string | null {
  try {
    return storage?.getItem(OWNER_MODE_STORAGE_KEY) ?? null;
  } catch {
    return null;
  }
}

export function storeMode(storage: Pick<Storage, "setItem"> | null | undefined, mode: OwnerMode): void {
  try {
    storage?.setItem(OWNER_MODE_STORAGE_KEY, mode);
  } catch {
    /* private mode or quota: the URL still carries the mode */
  }
}
