import { getPool } from "./db";
import { isReachableEmail } from "./email-reachable";
import { sendMail, type MailSendResult } from "./mail";

export const TELEGRAM_BOT_HANDLE = "@baatkhatabot";
export const TELEGRAM_BOT_URL = "https://t.me/baatkhatabot";

type WelcomeCopy = { subject: string; greeting: string; body: string[] };

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function copyFor(language: string, shopName: string, name: string): WelcomeCopy {
  if (language === "hi") {
    return {
      subject: `${shopName} का Telegram बॉट`,
      greeting: name ? `नमस्ते ${name},` : "नमस्ते,",
      body: [
        `${shopName} में आपकी खरीदारी दर्ज की गई है। अब आप Telegram पर ${TELEGRAM_BOT_HANDLE} को अपनी सूची भेजकर ऑर्डर कर सकते हैं।`,
        `बॉट खोलें: ${TELEGRAM_BOT_URL}`,
      ],
    };
  }
  const english = [
    `Your purchase at ${shopName} has been recorded. You can now order by sending your list to ${TELEGRAM_BOT_HANDLE} on Telegram.`,
    `Open the bot: ${TELEGRAM_BOT_URL}`,
  ];
  if (language === "en") return { subject: `${shopName} is on Telegram`, greeting: name ? `Hi ${name},` : "Hi,", body: english };
  // Language not known: English first, then Hinglish.
  return {
    subject: `${shopName} is on Telegram / ${shopName} ab Telegram par`,
    greeting: name ? `Hi ${name},` : "Hi,",
    body: [
      ...english,
      `Hinglish: ${shopName} se aapki kharidari darj ho gayi hai. Ab aap Telegram par ${TELEGRAM_BOT_HANDLE} ko apni list bhejkar order kar sakte hain.`,
      `Bot kholein: ${TELEGRAM_BOT_URL}`,
    ],
  };
}

/** Welcome email text. `language` is the customer's language when known (en, hi), else English plus Hinglish. */
export function buildWelcomeEmail(input: {
  shopName: string;
  customerName?: string | null;
  language?: string | null;
}): { subject: string; text: string; html: string } {
  const shopName = input.shopName.trim() || "Our shop";
  const name = (input.customerName ?? "").trim();
  const copy = copyFor(input.language ?? "", shopName, name);
  const text = [copy.greeting, "", ...copy.body.flatMap((line) => [line, ""]), `Thanks, ${shopName}`].join("\n");
  const html = [
    `<p>${escapeHtml(copy.greeting)}</p>`,
    ...copy.body.map((line) => `<p>${escapeHtml(line)}</p>`),
    `<p>Thanks, ${escapeHtml(shopName)}</p>`,
  ].join("\n");
  return { subject: copy.subject.slice(0, 200), text, html };
}

async function logWelcome(shopId: string, action: string, detail: Record<string, unknown>): Promise<void> {
  try {
    await getPool().query(`INSERT INTO action_log (shop_id, actor, action, detail) VALUES ($1, 'agent', $2, $3::jsonb)`, [
      shopId,
      action,
      JSON.stringify(detail),
    ]);
  } catch (err) {
    console.error("welcome email action_log failed", err instanceof Error ? err.message : err);
  }
}

export type WelcomeOutcome = "sent" | "not_due" | "failed";

/**
 * Send the welcome email for an owner-created order when it is due: the order came from the owner
 * counter, it is the customer's first order, the customer row was created with it, the customer has a
 * reachable email, and no welcome email went out before. The send is claimed in the database first,
 * so two calls cannot both send. A failed send releases the claim so Mark paid can retry.
 * Never throws.
 */
export async function sendWelcomeEmailIfDue(orderId: string): Promise<WelcomeOutcome> {
  try {
    const pool = getPool();
    const found = await pool.query(
      `SELECT o.shop_id, o.customer_id, c.name, c.email, c.language, s.name AS shop_name
       FROM orders o
       JOIN customers c ON c.id = o.customer_id AND c.shop_id = o.shop_id
       JOIN shops s ON s.id = o.shop_id
       WHERE o.id = $1 AND o.source = 'owner' AND c.email IS NOT NULL AND c.welcome_email_sent_at IS NULL
         AND c.created_at >= o.created_at - interval '1 minute'
         AND NOT EXISTS (
           SELECT 1 FROM orders earlier
           WHERE earlier.customer_id = o.customer_id AND earlier.id <> o.id
             AND (earlier.created_at, earlier.id) < (o.created_at, o.id)
         )`,
      [orderId],
    );
    const row = found.rows[0];
    if (!row || !isReachableEmail(row.email)) return "not_due";
    const shopId = String(row.shop_id);
    const customerId = String(row.customer_id);
    const claimed = await pool.query(
      `UPDATE customers SET welcome_email_sent_at = clock_timestamp()
       WHERE id = $1 AND welcome_email_sent_at IS NULL RETURNING id`,
      [customerId],
    );
    if (claimed.rows.length === 0) return "not_due";
    let result: MailSendResult;
    try {
      const message = buildWelcomeEmail({ shopName: String(row.shop_name ?? ""), customerName: String(row.name ?? "") });
      result = await sendMail({ to: String(row.email), ...message });
    } catch {
      result = { ok: false, reason: "provider_error" };
    }
    if (result.ok) {
      await logWelcome(shopId, "welcome_email_sent", { customer_id: customerId, order_id: orderId, provider: result.provider });
      return "sent";
    }
    await pool.query(`UPDATE customers SET welcome_email_sent_at = NULL WHERE id = $1`, [customerId]);
    await logWelcome(shopId, result.reason === "not_configured" ? "welcome_email_skipped" : "welcome_email_failed", {
      customer_id: customerId,
      order_id: orderId,
      reason: result.reason,
    });
    return "failed";
  } catch (err) {
    console.error("welcome email failed", err instanceof Error ? err.message : err);
    return "failed";
  }
}
