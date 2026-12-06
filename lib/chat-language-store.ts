/**
 * Storage for the "/language" choice.
 * Customers: customers.language + customers.language_locked (web, Telegram and WhatsApp all resolve to a customers row).
 * Owner: shops.owner_language + shops.owner_language_locked.
 * Locked means the saved language beats per-message detection. "/language auto" clears the lock and keeps the saved default.
 */
import { parseChatLanguagePreference, type ChatLanguagePreference } from "./chat-language-preference";
import { getPool } from "./db";
import type { LanguageCommandState } from "./chat-language-command";

export async function loadCustomerLanguageState(customerId: string, shopId: string): Promise<LanguageCommandState | null> {
  const res = await getPool().query(`SELECT language, language_locked FROM customers WHERE id = $1 AND shop_id = $2`, [
    customerId,
    shopId,
  ]);
  const row = res.rows[0];
  if (!row) return null;
  return { language: parseChatLanguagePreference(row.language), locked: row.language_locked === true };
}

/** `language` null clears the lock only. */
export async function saveCustomerLanguage(
  customerId: string,
  shopId: string,
  language: ChatLanguagePreference | null,
): Promise<void> {
  if (language) {
    await getPool().query(`UPDATE customers SET language = $3, language_locked = true WHERE id = $1 AND shop_id = $2`, [
      customerId,
      shopId,
      language,
    ]);
    return;
  }
  await getPool().query(`UPDATE customers SET language_locked = false WHERE id = $1 AND shop_id = $2`, [customerId, shopId]);
}

export async function loadOwnerLanguageState(shopId: string): Promise<LanguageCommandState> {
  try {
    const res = await getPool().query(`SELECT owner_language, owner_language_locked FROM shops WHERE id = $1 LIMIT 1`, [shopId]);
    const row = res.rows[0];
    return { language: parseChatLanguagePreference(row?.owner_language, "hi"), locked: row?.owner_language_locked === true };
  } catch (err) {
    console.warn(`[chat-language] could not load owner language lock (is migration 032 applied?): ${err instanceof Error ? err.message : "unknown"}`);
    return { language: "hinglish", locked: false };
  }
}

export async function saveOwnerLanguage(shopId: string, language: ChatLanguagePreference | null): Promise<void> {
  if (language) {
    await getPool().query(`UPDATE shops SET owner_language = $2, owner_language_locked = true WHERE id = $1`, [shopId, language]);
    return;
  }
  await getPool().query(`UPDATE shops SET owner_language_locked = false WHERE id = $1`, [shopId]);
}
