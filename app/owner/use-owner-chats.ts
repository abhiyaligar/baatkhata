"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  chatStorageKey,
  newChatId,
  parseChats,
  removeChat,
  upsertChat,
  type OwnerChatRecord,
  type StoredTurn,
} from "../../lib/owner-ai-chats";

/** Saves the live Owner AI thread into the browser list and exposes open, delete and new. */
export function useOwnerChats<T extends StoredTurn>(shopId: string | null, turns: T[]) {
  const [chats, setChats] = useState<OwnerChatRecord[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const activeRef = useRef<string | null>(null);
  const skipRef = useRef<T[] | null>(null);
  const chatsRef = useRef<OwnerChatRecord[]>([]);

  const commit = useCallback(
    (next: OwnerChatRecord[]) => {
      chatsRef.current = next;
      setChats(next);
      if (!shopId) return;
      try {
        window.localStorage.setItem(chatStorageKey(shopId), JSON.stringify(next));
      } catch {
        /* storage full or blocked: the list stays in memory for this visit */
      }
    },
    [shopId],
  );

  useEffect(() => {
    if (!shopId) return;
    let next: OwnerChatRecord[] = [];
    try {
      next = parseChats(window.localStorage.getItem(chatStorageKey(shopId)));
    } catch {
      /* ignore */
    }
    chatsRef.current = next;
    setChats(next);
    setLoaded(true);
  }, [shopId]);

  useEffect(() => {
    if (!loaded || turns.length === 0 || skipRef.current === turns) return;
    if (!activeRef.current) {
      activeRef.current = newChatId();
      setActiveId(activeRef.current);
    }
    commit(upsertChat(chatsRef.current, activeRef.current, turns));
  }, [turns, loaded, commit]);

  /** Returns the saved turns to show, or null when the chat is gone. */
  const open = useCallback((id: string): T[] | null => {
    const found = chatsRef.current.find((chat) => chat.id === id);
    if (!found) return null;
    activeRef.current = id;
    setActiveId(id);
    const restored = found.turns as T[];
    skipRef.current = restored;
    return restored;
  }, []);

  const startNew = useCallback(() => {
    activeRef.current = null;
    skipRef.current = null;
    setActiveId(null);
  }, []);

  const remove = useCallback(
    (id: string): boolean => {
      commit(removeChat(chatsRef.current, id));
      if (activeRef.current !== id) return false;
      activeRef.current = null;
      setActiveId(null);
      return true;
    },
    [commit],
  );

  return { chats, loaded, activeId, open, startNew, remove };
}
