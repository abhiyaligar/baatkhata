/**
 * Past Owner AI chats, kept in this browser (localStorage), one list per shop.
 * Why local: the owner chat has no server thread table (each message is sent with its own history
 * and a small session memo), the desk is a single-owner PIN session, and a table would need
 * per-device ownership rules for no gain. Pure helpers here; the hook in app/owner does the storage.
 */
export type StoredTurn = {
  id: string;
  role: "user" | "assistant";
  content: string;
  tools?: string[];
  activity?: string[];
  cards?: unknown[];
};

export type OwnerChatRecord = {
  id: string;
  title: string;
  updatedAt: number;
  turns: StoredTurn[];
};

export const MAX_STORED_CHATS = 30;
export const MAX_TURNS_PER_CHAT = 80;
export const CHAT_TITLE_LENGTH = 48;

export function chatStorageKey(shopId: string): string {
  return `baatkhata.owner-ai.chats.${shopId}`;
}

export function titleFromTurns(turns: readonly { role: string; content: string }[]): string {
  const first = turns.find((turn) => turn.role === "user" && turn.content.trim());
  const text = (first?.content ?? "").replace(/\s+/g, " ").trim();
  if (!text) return "New chat";
  return text.length > CHAT_TITLE_LENGTH ? `${text.slice(0, CHAT_TITLE_LENGTH - 1).trimEnd()}…` : text;
}

export function newChatId(now = Date.now(), random = Math.random()): string {
  return `chat-${now.toString(36)}-${Math.floor(random * 1e6).toString(36)}`;
}

function isTurn(value: unknown): value is StoredTurn {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return typeof row.id === "string" && (row.role === "user" || row.role === "assistant") && typeof row.content === "string";
}

/** Tolerant parse: bad JSON or bad rows are dropped, never thrown. Newest first. */
export function parseChats(raw: string | null | undefined): OwnerChatRecord[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const chats: OwnerChatRecord[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    if (typeof row.id !== "string" || !Array.isArray(row.turns)) continue;
    const turns = row.turns.filter(isTurn);
    if (turns.length === 0) continue;
    chats.push({
      id: row.id,
      title: typeof row.title === "string" && row.title ? row.title : titleFromTurns(turns),
      updatedAt: typeof row.updatedAt === "number" ? row.updatedAt : 0,
      turns,
    });
  }
  return chats.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_STORED_CHATS);
}

/** Insert or replace one chat, newest first, capped. Empty chats are never stored. */
export function upsertChat(
  chats: readonly OwnerChatRecord[],
  id: string,
  turns: readonly StoredTurn[],
  now = Date.now(),
): OwnerChatRecord[] {
  if (turns.length === 0) return [...chats];
  const record: OwnerChatRecord = {
    id,
    title: titleFromTurns(turns),
    updatedAt: now,
    turns: turns.slice(-MAX_TURNS_PER_CHAT),
  };
  return [record, ...chats.filter((chat) => chat.id !== id)].slice(0, MAX_STORED_CHATS);
}

export function removeChat(chats: readonly OwnerChatRecord[], id: string): OwnerChatRecord[] {
  return chats.filter((chat) => chat.id !== id);
}
