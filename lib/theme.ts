/** Shared BaatKhata theme preference (Counter + Owner). */
export const BK_THEME_KEY = "bk-theme";
const LEGACY_THEME_KEYS = ["baatkhata-theme", "baatkhata-owner-theme"] as const;

export type BkTheme = "light" | "dark";

export function readBkTheme(): BkTheme | null {
  if (typeof window === "undefined") return null;
  try {
    const primary = window.localStorage.getItem(BK_THEME_KEY);
    if (primary === "dark" || primary === "light") return primary;
    for (const key of LEGACY_THEME_KEYS) {
      const legacy = window.localStorage.getItem(key);
      if (legacy === "dark" || legacy === "light") return legacy;
    }
  } catch {
    /* ignore */
  }
  return null;
}

export function writeBkTheme(theme: BkTheme) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(BK_THEME_KEY, theme);
  } catch {
    /* ignore */
  }
}

export function resolveInitialDark(): boolean {
  const stored = readBkTheme();
  if (stored === "dark") return true;
  if (stored === "light") return false;
  try {
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  } catch {
    return false;
  }
}
