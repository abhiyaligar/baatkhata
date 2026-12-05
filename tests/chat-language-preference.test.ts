import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CHAT_LANGUAGE_PREFERENCE_OPTIONS,
  DEFAULT_CHAT_LANGUAGE,
  isChatLanguagePreference,
  parseChatLanguagePreference,
} from "../lib/chat-language-preference";
import { resolveOwnerReplyLanguage } from "../lib/owner-assistant-language";
import { languageOf } from "../lib/agent/extract";

const root = join(process.cwd());

describe("chat language preference", () => {
  it("parses the Owner/Counter preference set and defaults to hinglish", () => {
    expect(DEFAULT_CHAT_LANGUAGE).toBe("hinglish");
    expect(isChatLanguagePreference("kn")).toBe(true);
    expect(isChatLanguagePreference("english")).toBe(false);
    expect(parseChatLanguagePreference("kanglish")).toBe("kanglish");
    expect(parseChatLanguagePreference("nope")).toBe("hinglish");
    expect(CHAT_LANGUAGE_PREFERENCE_OPTIONS.map((row) => row.id)).toEqual([
      "hinglish",
      "hi",
      "kn",
      "kanglish",
    ]);
  });

  it("uses preference as extract fallback when detection is unknown", () => {
    expect(languageOf("!!!", "kn")).toBe("kn");
    expect(languageOf("2 colgate lal", "kn")).toBe("hinglish");
  });

  it("Owner AI falls back to Settings preference when turns are ambiguous", () => {
    expect(resolveOwnerReplyLanguage("", [], "kn")).toBe("kn");
    expect(resolveOwnerReplyLanguage("onda soap beku", [], "hi")).toBe("kanglish");
    expect(resolveOwnerReplyLanguage("", [], null)).toBe("hinglish");
  });

  it("wires signup + Settings controls without an Owner Desk language picker", () => {
    const counter = readFileSync(join(root, "app/counter/page.tsx"), "utf8");
    const settings = readFileSync(join(root, "app/settings/page.tsx"), "utf8");
    const panels = readFileSync(join(root, "app/owner/panels.tsx"), "utf8");
    const ownerPage = readFileSync(join(root, "app/owner/page.tsx"), "utf8");
    const migration = readFileSync(join(root, "db/migrations/013_owner_chat_language.sql"), "utf8");
    const assistant = readFileSync(join(root, "lib/owner-assistant.ts"), "utf8");

    expect(counter).toMatch(/Default chat language/);
    expect(counter).toMatch(/CHAT_LANGUAGE_PREFERENCE_OPTIONS/);
    expect(counter).toMatch(/language: fields\.language/);
    expect(settings).toMatch(/Chat language/);
    expect(settings).toMatch(/\/api\/auth\/language/);
    expect(settings).toMatch(/\/api\/owner\/language/);
    expect(settings).toMatch(/Default chat language/);
    expect(panels).not.toMatch(/Default chat language/);
    expect(panels).not.toMatch(/CHAT_LANGUAGE_PREFERENCE/);
    expect(ownerPage).not.toMatch(/CHAT_LANGUAGE_PREFERENCE/);
    expect(migration).toMatch(/kanglish/);
    expect(assistant).toMatch(/preferred_language|loadShopChatLanguagePreference/);
    expect(assistant).toMatch(/resolveOwnerReplyLanguage\(userText, history, preferred\)/);
  });
});
