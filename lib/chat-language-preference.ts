/**
 * Default chat language preference shared by Counter signup/Settings and Owner AI.
 * Matches Owner Catalogue reply languages (also used by Counter).
 * Persistence: customers.language (signed-in Counter) and shops.owner_language (Owner desk).
 * localStorage mirrors the last choice for first-run prefills only.
 */

export type ChatLanguagePreference = "hi" | "hinglish" | "kn" | "kanglish";

export const DEFAULT_CHAT_LANGUAGE: ChatLanguagePreference = "hinglish";

export const CHAT_LANGUAGE_PREFERENCE_IDS = [
  "hinglish",
  "hi",
  "kn",
  "kanglish",
] as const satisfies readonly ChatLanguagePreference[];

/** Short labels for signup + Settings (Clean Desk). */
export const CHAT_LANGUAGE_PREFERENCE_OPTIONS: ReadonlyArray<{
  id: ChatLanguagePreference;
  label: string;
}> = [
  { id: "hinglish", label: "Hinglish" },
  { id: "hi", label: "Hindi" },
  { id: "kn", label: "Kannada" },
  { id: "kanglish", label: "Kanglish" },
];

export const BK_CHAT_LANGUAGE_KEY = "baatkhata-chat-language";

export function isChatLanguagePreference(value: unknown): value is ChatLanguagePreference {
  return typeof value === "string" && (CHAT_LANGUAGE_PREFERENCE_IDS as readonly string[]).includes(value);
}

export function parseChatLanguagePreference(
  value: unknown,
  fallback: ChatLanguagePreference = DEFAULT_CHAT_LANGUAGE,
): ChatLanguagePreference {
  return isChatLanguagePreference(value) ? value : fallback;
}

export function chatLanguagePreferenceLabel(id: ChatLanguagePreference): string {
  return CHAT_LANGUAGE_PREFERENCE_OPTIONS.find((row) => row.id === id)?.label ?? id;
}

/** Client-only mirror used to prefill signup / Settings before a server value exists. */
export function readBkChatLanguage(): ChatLanguagePreference | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(BK_CHAT_LANGUAGE_KEY);
    return isChatLanguagePreference(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function writeBkChatLanguage(language: ChatLanguagePreference): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(BK_CHAT_LANGUAGE_KEY, language);
  } catch {
    /* ignore quota / private mode */
  }
}
