/**
 * Reply language for a Telegram or WhatsApp peer when no order is in hand (a failed photo or voice note).
 * Read-only: it never creates a customer row. Falls back to Hinglish when the peer or the database is unknown.
 */
import { getPool } from "./db";
import { isLanguageId, type LanguageId } from "./languages";

export async function peerReplyLanguage(channel: "telegram" | "whatsapp", remoteId: string): Promise<LanguageId> {
  const column = channel === "telegram" ? "telegram_chat_id" : "whatsapp_remote_id";
  try {
    const res = await getPool().query(`SELECT language FROM customers WHERE ${column} = $1 LIMIT 1`, [remoteId.trim()]);
    const value = res.rows[0]?.language;
    if (typeof value === "string" && isLanguageId(value)) return value;
  } catch {
    // Unknown peer or database trouble: the default below still gives a reply.
  }
  return "hinglish";
}

/** Neutral line for a failure that was not a read problem: the order may or may not exist, so ask to check first. */
export function mediaFailedText(language: LanguageId): string {
  switch (language) {
    case "hinglish":
      return "Dukaan ki taraf se kuch gadbad ho gayi. Apna order dekh lein, aur na dikhe tabhi phir bhejein.";
    default:
      return "Something went wrong on our side. Please check your order and send again only if it is missing.";
    case "hi":
      return "हमारी तरफ से कुछ गड़बड़ हो गई। कृपया अपना ऑर्डर देखें, और अगर न दिखे तभी फिर भेजें।";
    case "kn":
      return "ನಮ್ಮ ಕಡೆ ಏನೋ ತೊಂದರೆ ಆಯಿತು. ದಯವಿಟ್ಟು ನಿಮ್ಮ order ನೋಡಿ, ಕಾಣದಿದ್ದರೆ ಮಾತ್ರ ಮತ್ತೆ ಕಳುಹಿಸಿ.";
    case "kanglish":
      return "Namma kade enO tondare aayitu. Dayavittu nimma order nodi, kaanadiddare maatra matte kalisi.";
    case "ta":
      return "எங்கள் பக்கம் ஏதோ பிழை ஏற்பட்டது. உங்கள் ஆர்டரைப் பார்த்து, இல்லையென்றால் மட்டும் மீண்டும் அனுப்புங்கள்.";
    case "tanglish":
      return "Engal pakkam edho problem aachu. Unga order-a paarunga, illana mattum thirumba anuppunga.";
  }
}
