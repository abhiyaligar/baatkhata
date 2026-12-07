/**
 * Owner bot file delivery. Owner AI export tools answer with a signed link to the owner download route.
 * On Telegram that relative link is no use, so the file itself is sent with sendDocument. If the file is too big
 * or Telegram refuses it, the reply keeps a full link instead. Links for another shop are left untouched.
 */
import { generate, verifyDownloadToken } from "./connectors/generate";
import { DOWNLOAD_PATH } from "./owner-assistant-exports";
import { publicBaseUrl } from "./site-url";
import { OWNER_TG_MAX_UPLOAD_BYTES, sendOwnerDocument } from "./webhooks/telegram-owner";

const LINK_PREFIX = `(?:https?://[^\\s)]*)?${DOWNLOAD_PATH.replace(/\//g, "\\/")}\\?token=`;
const LINK = new RegExp(`${LINK_PREFIX}([A-Za-z0-9_.-]+)`, "g");

/** Sends every export file mentioned in the reply as a document and returns the reply text to show. Never throws. */
export async function attachExportFiles(chatId: string, shopId: string, message: string): Promise<string> {
  const matches = [...message.matchAll(LINK)];
  if (matches.length === 0) return message;
  let out = message;
  const seen = new Set<string>();
  for (const match of matches) {
    const token = match[1] ?? "";
    if (seen.has(token)) continue;
    seen.add(token);
    const target = verifyDownloadToken(token);
    if (!target || target.shop_id !== shopId) continue;
    const fullLink = `${publicBaseUrl()}${DOWNLOAD_PATH}?token=${token}`;
    let sent = false;
    try {
      const file = await generate(target);
      const bytes = Buffer.isBuffer(file.body) ? file.body : Buffer.from(file.body);
      if (bytes.length > 0 && bytes.length <= OWNER_TG_MAX_UPLOAD_BYTES) {
        await sendOwnerDocument(chatId, file.filename, bytes);
        sent = true;
      }
    } catch {
      // Fall back to the link below. Nothing from the failure is shown or logged.
    }
    out = out.replace(new RegExp(`${LINK_PREFIX}${token.replace(/\./g, "\\.")}`, "g"), () => (sent ? "" : fullLink));
  }
  return out.replace(/\n{3,}/g, "\n\n").trim();
}
