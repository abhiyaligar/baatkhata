/**
 * Udhaar reminders: the message a customer gets (in their own language), which channel reaches them,
 * and the send itself. Only called after the owner confirmed (see lib/owner-assistant-udhaar.ts).
 * Channels: Telegram chat id, WhatsApp (only when configured on the server), email via lib/mail.ts.
 */
import { loadTelegramConfig } from "./telegram-config";
import { loadWhatsAppConfig } from "./whatsapp-config";
import type { ChatLanguagePreference } from "./chat-language-preference";
import { parseChatLanguagePreference } from "./chat-language-preference";
import { channelGap } from "./channels";
import { getPool } from "./db";
import { isReachableEmail } from "./email-reachable";
import { HttpError } from "./http-error";
import { mailConfigured, sendMail } from "./mail";
import { getBalance } from "./udhaar";
import { sendTelegramText } from "./webhooks/telegram";
import { sendWhatsAppText } from "./webhooks/whatsapp";

export type ReminderChannel = "telegram" | "whatsapp" | "email";

function rupees(paise: number): string {
  const whole = paise % 100 === 0;
  return `Rs ${whole ? String(paise / 100) : (paise / 100).toFixed(2)}`;
}

type Template = (name: string, amount: string, shop: string) => string;

/**
 * One polite reminder per supported reply language. Amount is the exact balance from the ledger.
 * NEEDS NATIVE-SPEAKER REVIEW for every line except English.
 */
const TEMPLATES: Record<ChatLanguagePreference, Template> = {
  en: (name, amount, shop) => `Hello ${name}, a gentle reminder from ${shop}: ${amount} is pending on your udhaar account. Please pay when you can. Thank you!`,
  hinglish: (name, amount, shop) => `Namaste ${name}, ${shop} ki taraf se yaad dilana hai: aapke udhaar khate mein ${amount} baaki hai. Jab ho sake tab de dijiye. Dhanyavaad!`,
  hi: (name, amount, shop) => `नमस्ते ${name}, ${shop} की ओर से याद दिला रहे हैं: आपके उधार खाते में ${amount} बाकी है। कृपया सुविधा से चुका दें। धन्यवाद!`,
  kn: (name, amount, shop) => `ನಮಸ್ಕಾರ ${name}, ${shop} ಕಡೆಯಿಂದ ನೆನಪಿಸುತ್ತಿದ್ದೇವೆ: ನಿಮ್ಮ ಉದಾರಿ ಖಾತೆಯಲ್ಲಿ ${amount} ಬಾಕಿ ಇದೆ. ಅನುಕೂಲವಾದಾಗ ಪಾವತಿಸಿ. ಧನ್ಯವಾದ!`,
  kanglish: (name, amount, shop) => `Namaskara ${name}, ${shop} inda nenapu: nimma udhaar khatedalli ${amount} baaki ide. Anukoolavaadaaga kodi. Dhanyavaadagalu!`,
  ta: (name, amount, shop) => `வணக்கம் ${name}, ${shop} கடையிலிருந்து நினைவூட்டல்: உங்கள் கடன் கணக்கில் ${amount} பாக்கி உள்ளது. வசதிப்படும் போது செலுத்துங்கள். நன்றி!`,
  tanglish: (name, amount, shop) => `Vanakkam ${name}, ${shop} kadaiyilirundhu ninaivoottal: ungal kadan kanakkil ${amount} baaki irukku. Vasathi irukkum bodhu kudunga. Nandri!`,
  te: (name, amount, shop) => `నమస్కారం ${name}, ${shop} నుండి గుర్తు చేస్తున్నాము: మీ అప్పు ఖాతాలో ${amount} బాకీ ఉంది. వీలైనప్పుడు చెల్లించండి. ధన్యవాదాలు!`,
  telgish: (name, amount, shop) => `Namaskaram ${name}, ${shop} nundi gurthu chesthunnam: mee appu khaatalo ${amount} baaki undi. Veelainappudu chellinchandi. Dhanyavaadaalu!`,
  ml: (name, amount, shop) => `നമസ്കാരം ${name}, ${shop} ൽ നിന്നുള്ള ഓർമ്മപ്പെടുത്തൽ: നിങ്ങളുടെ കടം കണക്കിൽ ${amount} ബാക്കിയുണ്ട്. സൗകര്യം പോലെ അടയ്ക്കുക. നന്ദി!`,
  malayalish: (name, amount, shop) => `Namaskaram ${name}, ${shop} il ninnulla ormappeduthal: ningalude kadam kanakkil ${amount} baakkiyundu. Saukaryam pole adaykkuka. Nandi!`,
};

export function udhaarReminderText(input: { name: string; balancePaise: number; shopName: string; language: string }): string {
  const lang = parseChatLanguagePreference(input.language);
  return TEMPLATES[lang](input.name, rupees(input.balancePaise), input.shopName);
}

export type ReminderTarget = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  language: string;
  telegram_chat_id: string | null;
  whatsapp_remote_id: string | null;
};

/** Server-side setup, read once per call so tests can change env. */
/** Loads saved Telegram settings first, so a cold instance reports the real setup. */
export async function loadReminderSetup(): Promise<ReturnType<typeof reminderSetup>> {
  await loadTelegramConfig();
  await loadWhatsAppConfig();
  return reminderSetup();
}

export function reminderSetup(): { telegram: boolean; whatsapp: boolean; email: boolean } {
  return { telegram: channelGap("telegram") === null, whatsapp: channelGap("whatsapp") === null, email: mailConfigured() };
}

/** The first channel that can reach this customer right now, or null. Telegram, then WhatsApp, then email. */
export function pickReminderChannel(
  target: Pick<ReminderTarget, "email" | "phone" | "telegram_chat_id" | "whatsapp_remote_id">,
  setup = reminderSetup(),
): ReminderChannel | null {
  if (setup.telegram && target.telegram_chat_id?.trim()) return "telegram";
  if (setup.whatsapp && (target.whatsapp_remote_id?.trim() || (target.phone ?? "").replace(/\D/g, ""))) return "whatsapp";
  if (setup.email && isReachableEmail(target.email)) return "email";
  return null;
}

/** Why nothing can be sent, in words the owner can act on. */
export function noChannelMessage(names: string[], setup = reminderSetup()): string {
  const who = names.length === 1 ? names[0]! : `${names.length} customers`;
  const gaps: string[] = [];
  if (!setup.telegram) gaps.push("Telegram is not set up on the server");
  if (!setup.whatsapp) gaps.push("WhatsApp is not set up on the server");
  if (!setup.email) gaps.push("email is not set up on the server");
  const why = gaps.length > 0 ? ` (${gaps.join(", ")})` : "";
  return `I cannot reach ${who} with a reminder: no Telegram chat, WhatsApp or email works for them${why}. Add a contact in the customer's profile or ask them in person.`;
}

export async function loadReminderTargets(shopId: string, customerIds: string[]): Promise<ReminderTarget[]> {
  await loadTelegramConfig();
  await loadWhatsAppConfig();
  if (customerIds.length === 0) return [];
  const rows = await getPool().query(
    `SELECT id, name, phone, email, language, telegram_chat_id, whatsapp_remote_id
     FROM customers WHERE shop_id = $1 AND id = ANY($2::uuid[]) AND archived_at IS NULL`,
    [shopId, customerIds],
  );
  return rows.rows.map((row) => ({
    id: String(row.id),
    name: String(row.name),
    phone: row.phone ? String(row.phone) : null,
    email: row.email ? String(row.email) : null,
    language: String(row.language ?? ""),
    telegram_chat_id: row.telegram_chat_id ? String(row.telegram_chat_id) : null,
    whatsapp_remote_id: row.whatsapp_remote_id ? String(row.whatsapp_remote_id) : null,
  }));
}

export async function sendReminderTo(
  target: ReminderTarget,
  channel: ReminderChannel,
  text: string,
  shopName: string,
): Promise<void> {
  if (channel === "telegram") return sendTelegramText(target.telegram_chat_id ?? "", text);
  if (channel === "whatsapp") return sendWhatsAppText(target.whatsapp_remote_id || (target.phone ?? ""), text);
  const sent = await sendMail({ to: target.email ?? "", subject: `Reminder from ${shopName}`.slice(0, 200), text });
  if (!sent.ok) throw new Error(sent.reason === "provider_error" ? `Email: ${sent.detail ?? "not accepted"}` : `Email not sent (${sent.reason})`);
}

/** Owner pressed Send reminder (after the confirm dialog): one customer, best channel, balance read now. */
export async function sendReminderNow(shopId: string, customerId: string): Promise<{ channel: ReminderChannel; balance_paise: number; name: string }> {
  const kept = (await getBalance(shopId, customerId)).customer_id;
  const [target] = await loadReminderTargets(shopId, [kept]);
  if (!target) throw new HttpError(404, "Customer not found");
  const balance = (await getBalance(shopId, target.id)).balance_paise;
  if (balance <= 0) throw new HttpError(409, `${target.name} owes nothing, so there is nothing to remind`);
  const channel = pickReminderChannel(target);
  if (!channel) throw new HttpError(409, noChannelMessage([target.name]));
  const shop = await getPool().query(`SELECT name FROM shops WHERE id = $1`, [shopId]);
  const shopName = String(shop.rows[0]?.name ?? "Your shop");
  try {
    await sendReminderTo(target, channel, udhaarReminderText({ name: target.name, balancePaise: balance, shopName, language: target.language }), shopName);
  } catch (err) {
    throw new HttpError(502, `Reminder not sent: ${err instanceof Error ? err.message : "send failed"}`);
  }
  await getPool().query(`INSERT INTO action_log (shop_id, actor, action, detail) VALUES ($1, 'owner', 'udhaar_reminder_sent', $2::jsonb)`, [
    shopId,
    JSON.stringify({ customer_id: target.id, channel, balance_paise: balance }),
  ]);
  return { channel, balance_paise: balance, name: target.name };
}
