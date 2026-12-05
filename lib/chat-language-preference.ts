/**
 * Default chat language preference shared by Counter signup/Settings and Owner AI.
 * Matches Owner Catalogue reply languages (also used by Counter).
 * Persistence: customers.language (signed-in Counter) and shops.owner_language (Owner desk).
 * localStorage mirrors the last choice for first-run prefills only.
 */

export type ChatLanguagePreference =
  | "hinglish"
  | "hi"
  | "en"
  | "kn"
  | "kanglish"
  | "ta"
  | "tanglish"
  | "te"
  | "telgish"
  | "ml"
  | "malayalish";

export const DEFAULT_CHAT_LANGUAGE: ChatLanguagePreference = "hinglish";

export const CHAT_LANGUAGE_PREFERENCE_IDS = [
  "hinglish",
  "hi",
  "en",
  "kn",
  "kanglish",
  "ta",
  "tanglish",
  "te",
  "telgish",
  "ml",
  "malayalish",
] as const satisfies readonly ChatLanguagePreference[];

/** Short labels for signup + Settings (Clean Desk). */
export const CHAT_LANGUAGE_PREFERENCE_OPTIONS: ReadonlyArray<{
  id: ChatLanguagePreference;
  label: string;
}> = [
  { id: "hinglish", label: "Hinglish (Hindi in English letters)" },
  { id: "hi", label: "Hindi" },
  { id: "en", label: "English" },
  { id: "kn", label: "Kannada" },
  { id: "kanglish", label: "Kanglish (Kannada in English letters)" },
  { id: "ta", label: "Tamil" },
  { id: "tanglish", label: "Tanglish (Tamil in English letters)" },
  { id: "te", label: "Telugu" },
  { id: "telgish", label: "Telgish (Telugu in English letters)" },
  { id: "ml", label: "Malayalam" },
  { id: "malayalish", label: "Manglish / Malayalish (Malayalam in English letters)" },
];

/** Shown in 400 responses so every route lists the same set. */
export const CHAT_LANGUAGE_PREFERENCE_ERROR = `language must be one of: ${CHAT_LANGUAGE_PREFERENCE_IDS.join(", ")}`;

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
