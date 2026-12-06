import { afterEach, describe, expect, it, vi } from "vitest";
import { BK_THEME_KEY, readBkTheme, resolveInitialDark, writeBkTheme } from "../lib/theme";

function installStorage(seed: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(seed));
  const localStorage = {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => store.clear(),
  };
  const matchMedia = vi.fn().mockReturnValue({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  vi.stubGlobal("window", { localStorage, matchMedia });
  vi.stubGlobal("localStorage", localStorage);
  vi.stubGlobal("matchMedia", matchMedia);
  return { store, matchMedia };
}

describe("bk-theme storage", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reads bk-theme first", () => {
    installStorage({ [BK_THEME_KEY]: "dark", "baatkhata-theme": "light" });
    expect(readBkTheme()).toBe("dark");
  });

  it("falls back to legacy baatkhata-theme", () => {
    installStorage({ "baatkhata-theme": "light" });
    expect(readBkTheme()).toBe("light");
  });

  it("writes only bk-theme", () => {
    const { store } = installStorage();
    writeBkTheme("dark");
    expect(store.get(BK_THEME_KEY)).toBe("dark");
    expect(store.has("baatkhata-theme")).toBe(false);
  });

  it("resolveInitialDark prefers stored light over system dark", () => {
    const { matchMedia } = installStorage({ [BK_THEME_KEY]: "light" });
    matchMedia.mockReturnValue({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    expect(resolveInitialDark()).toBe(false);
  });
});

describe("owner theme switch", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("labels the action and pressed state from the current theme", async () => {
    const { themeSwitchState } = await import("../lib/theme");
    expect(themeSwitchState(false)).toEqual({ label: "Switch to dark theme", pressed: false });
    expect(themeSwitchState(true)).toEqual({ label: "Switch to light theme", pressed: true });
  });

  it("toggleBkTheme writes the shared key and returns the new flag", async () => {
    const { store } = installStorage();
    const { toggleBkTheme } = await import("../lib/theme");
    expect(toggleBkTheme(false)).toBe(true);
    expect(store.get(BK_THEME_KEY)).toBe("dark");
    expect(toggleBkTheme(true)).toBe(false);
    expect(store.get(BK_THEME_KEY)).toBe("light");
  });

  it("owner sidebar renders the switch beside the mode pill, in both layouts", async () => {
    const { readFileSync } = await import("node:fs");
    const page = readFileSync("app/owner/page.tsx", "utf8");
    const chat = readFileSync("app/owner/ChatMode.tsx", "utf8");
    expect(page.match(/<ModeToggleRow /g)?.length).toBe(2);
    expect(page).toContain("toggleBkTheme");
    expect(chat).toContain("aria-pressed={state.pressed}");
  });
});
