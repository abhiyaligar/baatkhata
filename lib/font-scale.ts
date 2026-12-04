/** Client-only UI type scale (localStorage). No server / env / DB. */
export const BK_FONT_SCALE_KEY = "bk-font-scale";

export const BK_FONT_SCALE_DEFAULT = 1;
export const BK_FONT_SCALE_MIN = 0.85;
export const BK_FONT_SCALE_MAX = 1.2;
export const BK_FONT_SCALE_STEP = 0.05;

export function clampBkFontScale(value: number): number {
  if (!Number.isFinite(value)) return BK_FONT_SCALE_DEFAULT;
  const stepped = Math.round(value / BK_FONT_SCALE_STEP) * BK_FONT_SCALE_STEP;
  return Math.min(BK_FONT_SCALE_MAX, Math.max(BK_FONT_SCALE_MIN, Number(stepped.toFixed(2))));
}

export function readBkFontScale(): number {
  if (typeof window === "undefined") return BK_FONT_SCALE_DEFAULT;
  try {
    const raw = window.localStorage.getItem(BK_FONT_SCALE_KEY);
    if (raw == null || raw === "") return BK_FONT_SCALE_DEFAULT;
    return clampBkFontScale(Number(raw));
  } catch {
    return BK_FONT_SCALE_DEFAULT;
  }
}

export function writeBkFontScale(scale: number): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(BK_FONT_SCALE_KEY, String(clampBkFontScale(scale)));
  } catch {
    /* ignore quota / private mode */
  }
}

/** Apply scale to rem-based UI via root font-size + CSS var (browser only). */
export function applyBkFontScale(scale: number): void {
  if (typeof document === "undefined") return;
  const next = clampBkFontScale(scale);
  const root = document.documentElement;
  root.style.setProperty("--bk-font-scale", String(next));
  root.style.fontSize = `${16 * next}px`;
}

export function bumpBkFontScale(delta: number): number {
  const next = clampBkFontScale(readBkFontScale() + delta);
  writeBkFontScale(next);
  applyBkFontScale(next);
  return next;
}
