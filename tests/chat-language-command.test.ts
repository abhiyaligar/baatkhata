import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  languageCommandReply,
  LANGUAGE_LIST,
  parseLanguageCommand,
  replyLanguageInstruction,
} from "../lib/chat-language-command";
import { CHAT_LANGUAGE_PREFERENCE_IDS } from "../lib/chat-language-preference";
import { resolveOwnerReplyLanguage } from "../lib/owner-assistant-language";
import { resolveReplyLanguage } from "../lib/reply-language";
import { templatesFor } from "../lib/reply-templates";

describe("parseLanguageCommand", () => {
  it("accepts the command words and a bot suffix", () => {
    expect(parseLanguageCommand("/language kannada")).toEqual({ kind: "set", language: "kn" });
    expect(parseLanguageCommand("/lang Hindi")).toEqual({ kind: "set", language: "hi" });
    expect(parseLanguageCommand("/bhasha tamil")).toEqual({ kind: "set", language: "ta" });
    expect(parseLanguageCommand("/language@BaatKhataBot  telugu ")).toEqual({ kind: "set", language: "te" });
  });

  it("resolves every alias, native script and Latin mix", () => {
    const cases: Array<[string, string]> = [
      ["english", "en"], ["en", "en"], ["angrezi", "en"],
      ["hindi", "hi"], ["हिंदी", "hi"], ["हिन्दी", "hi"], ["hinglish", "hinglish"],
      ["kannada", "kn"], ["kn", "kn"], ["ಕನ್ನಡ", "kn"], ["Kanglish", "kanglish"],
      ["tamil", "ta"], ["தமிழ்", "ta"], ["tanglish", "tanglish"],
      ["telugu", "te"], ["తెలుగు", "te"], ["telgish", "telgish"],
      ["malayalam", "ml"], ["മലയാളം", "ml"], ["malayalish", "malayalish"], ["manglish", "malayalish"],
    ];
    for (const [name, id] of cases) expect(parseLanguageCommand(`/language ${name}`)).toEqual({ kind: "set", language: id });
  });

  it("covers all eleven ids", () => {
    const reached = new Set<string>();
    for (const name of LANGUAGE_LIST.split(", ")) {
      const parsed = parseLanguageCommand(`/language ${name}`);
      if (parsed?.kind === "set") reached.add(parsed.language);
    }
    expect([...reached].sort()).toEqual([...CHAT_LANGUAGE_PREFERENCE_IDS].sort());
  });

  it("handles bare, auto and unknown", () => {
    expect(parseLanguageCommand("/language")).toEqual({ kind: "show" });
    expect(parseLanguageCommand("/language auto")).toEqual({ kind: "auto" });
    expect(parseLanguageCommand("/language klingon")).toEqual({ kind: "unknown", name: "klingon" });
  });

  it("ignores ordinary messages", () => {
    expect(parseLanguageCommand("2 maggi")).toBeNull();
    expect(parseLanguageCommand("language kannada")).toBeNull();
    expect(parseLanguageCommand("/new")).toBeNull();
    expect(parseLanguageCommand(null)).toBeNull();
  });
});

describe("languageCommandReply", () => {
  it("confirms in the chosen language", () => {
    expect(languageCommandReply({ kind: "set", language: "en" }, { language: "en", locked: true })).toBe("Chat language changed to English.");
    expect(languageCommandReply({ kind: "set", language: "kn" }, { language: "kn", locked: true })).toContain("ಕನ್ನಡ");
    expect(languageCommandReply({ kind: "set", language: "ta" }, { language: "ta", locked: true })).toContain("தமிழுக்கு");
  });

  it("gives every language a distinct confirmation", () => {
    const seen = new Set(CHAT_LANGUAGE_PREFERENCE_IDS.map((id) => languageCommandReply({ kind: "set", language: id }, { language: id, locked: true })));
    expect(seen.size).toBe(CHAT_LANGUAGE_PREFERENCE_IDS.length);
  });

  it("answers an unknown name with the friendly list, never an error", () => {
    const text = languageCommandReply({ kind: "unknown", name: "x" }, { language: "en", locked: false });
    expect(text).toContain("kannada");
    expect(text).not.toMatch(/error|exception/i);
  });

  it("says when the choice could not be saved", () => {
    expect(languageCommandReply({ kind: "set", language: "en" }, { language: "en", locked: false }, false)).toContain("Log in");
  });

  it("the prompt line names the language and keeps product names", () => {
    expect(replyLanguageInstruction("kn")).toContain("Kannada");
    expect(replyLanguageInstruction("kanglish")).toContain("Kanglish");
    expect(replyLanguageInstruction("kn")).toMatch(/product names/);
  });

  it("every Telegram help lists /language", () => {
    for (const id of CHAT_LANGUAGE_PREFERENCE_IDS) expect(templatesFor(id).tgHelp).toContain("/language");
  });
});

describe("locked language beats detection", () => {
  it("customer: locked wins over a clear English message", () => {
    expect(resolveReplyLanguage({ latest: "please send two packets of milk", locked: "kn" })).toBe("kn");
    expect(resolveReplyLanguage({ latest: "please send two packets of milk", saved: "kn" })).toBe("en");
    expect(resolveReplyLanguage({ latest: "please send two packets of milk", locked: null })).toBe("en");
  });

  it("owner: locked wins over detection, unlocked does not", () => {
    expect(resolveOwnerReplyLanguage("which items are selling slowly this week", [], "kn", true)).toBe("kn");
    expect(resolveOwnerReplyLanguage("which items are selling slowly this week", [], "kn", false)).toBe("en");
  });
});

describe("owner /language is answered before any model call", () => {
  beforeEach(() => vi.resetModules());

  it("saves the choice and replies in it without calling the model", async () => {
    const saved: Array<string | null> = [];
    const chat = vi.fn();
    vi.doMock("../lib/chat-language-store", () => ({
      loadOwnerLanguageState: async () => ({ language: "hi", locked: false }),
      saveOwnerLanguage: async (_shop: string, language: string | null) => void saved.push(language),
    }));
    vi.doMock("../lib/sie", async (orig) => ({ ...((await orig()) as object), chat }));
    vi.doMock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
    const { runOwnerAssistant } = await import("../lib/owner-assistant");
    const result = await runOwnerAssistant("00000000-0000-4000-8000-000000000001", [], "/language kannada", null, {});
    expect(saved).toEqual(["kn"]);
    expect(result.message).toContain("ಕನ್ನಡ");
    expect(chat).not.toHaveBeenCalled();
    const auto = await runOwnerAssistant("00000000-0000-4000-8000-000000000001", [], "/language auto", null, {});
    expect(saved).toEqual(["kn", null]);
    expect(auto.message.length).toBeGreaterThan(0);
  });
});

describe("owner Telegram typed confirm and cancel in each language", () => {
  it("accepts native-script words", async () => {
    const { typedDecision } = await import("../lib/owner-telegram");
    for (const word of ["ಹೌದು", "ಸರಿ", "ஆம்", "అవును", "അതെ", "हाँ"]) expect(typedDecision(word)).toBe("ok");
    for (const word of ["ಬೇಡ", "வேண்டாம்", "వద్దు", "വേണ്ട", "नहीं"]) expect(typedDecision(word)).toBe("no");
    expect(typedDecision("ಹೌದು ಎಲ್ಲಾ ಬೆಲೆ ಬದಲಿಸಿ ದಯವಿಟ್ಟು")).toBeNull();
  });
});
