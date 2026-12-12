import { formatPaise } from "./agent/reply";
import { getPool } from "./db";
import { isReachableEmail } from "./email-reachable";
import { mailConfigured, sendMail, type MailSendResult } from "./mail";

export type ReceiptLine = {
  name: string;
  qty: number;
  lineTotalPaise: number | null;
};

export type OrderReceiptInput = {
  shopId: string;
  shopName: string;
  orderId: string;
  customerId: string | null;
  customerName: string | null;
  customerEmail: string | null;
  payMethod: "counter" | "upi";
  totalPaise: number;
  upiLink: string | null;
  lines: ReceiptLine[];
};

export type PasswordResetEmailInput = {
  shopId: string;
  shopName: string;
  customerId: string;
  customerEmail: string;
  customerName: string;
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function resultMeta(result: MailSendResult): Record<string, unknown> {
  if (result.ok) return { sent: true, provider: result.provider, message_id: result.id ?? null };
  return { sent: false, reason: result.reason, detail: result.detail ?? null };
}

async function logTrustAction(
  shopId: string,
  action: string,
  detail: Record<string, unknown>,
): Promise<void> {
  try {
    await getPool().query(
      `INSERT INTO action_log (shop_id, actor, action, detail) VALUES ($1, 'agent', $2, $3::jsonb)`,
      [shopId, action, JSON.stringify(detail)],
    );
  } catch (err) {
    console.error("trust email action_log failed", err instanceof Error ? err.message : err);
  }
}

export function buildOrderReceiptMessage(input: OrderReceiptInput): { subject: string; text: string; html: string } {
  const methodLabel = input.payMethod === "counter" ? "Cash on delivery" : "Contactless (UPI draft)";
  const lineText = input.lines
    .map((line) => {
      const total = line.lineTotalPaise == null ? "" : ` — ${formatPaise(line.lineTotalPaise)}`;
      return `• ${line.name} × ${line.qty}${total}`;
    })
    .join("\n");
  const subject = `${input.shopName} order receipt`;
  const greeting = input.customerName ? `Hi ${input.customerName},` : "Hi,";
  const text = [
    greeting,
    "",
    `Thanks for your order at ${input.shopName}.`,
    `Order: ${input.orderId}`,
    `Payment choice: ${methodLabel}`,
    `Total: ${formatPaise(input.totalPaise)}`,
    input.upiLink ? `UPI link (not collected yet): ${input.upiLink}` : null,
    "",
    "Items:",
    lineText || "(no priced lines)",
    "",
    "This is a receipt for your payment choice — BaatKhata does not charge cards.",
    "If you did not place this order, reply to the shop owner.",
  ]
    .filter((part) => part !== null)
    .join("\n");

  const lineHtml = input.lines
    .map((line) => {
      const total = line.lineTotalPaise == null ? "" : ` — ${escapeHtml(formatPaise(line.lineTotalPaise))}`;
      return `<li>${escapeHtml(line.name)} × ${escapeHtml(String(line.qty))}${total}</li>`;
    })
    .join("");

  const html = `
    <div style="font-family: system-ui, sans-serif; line-height: 1.45; color: #1a1a1a;">
      <p>${escapeHtml(greeting)}</p>
      <p>Thanks for your order at <strong>${escapeHtml(input.shopName)}</strong>.</p>
      <p>
        Order <code>${escapeHtml(input.orderId)}</code><br/>
        Payment choice: ${escapeHtml(methodLabel)}<br/>
        Total: <strong>${escapeHtml(formatPaise(input.totalPaise))}</strong>
      </p>
      ${input.upiLink ? `<p>UPI link (not collected yet): <code>${escapeHtml(input.upiLink)}</code></p>` : ""}
      <p>Items:</p>
      <ul>${lineHtml || "<li>(no priced lines)</li>"}</ul>
      <p style="color:#555;font-size:0.9em;">This is a receipt for your payment choice — BaatKhata does not charge cards.</p>
    </div>
  `.trim();

  return { subject, text, html };
}

export function buildPasswordResetNotice(input: PasswordResetEmailInput): {
  subject: string;
  text: string;
  html: string;
} {
  const subject = `${input.shopName} password changed`;
  const greeting = input.customerName ? `Hi ${input.customerName},` : "Hi,";
  const text = [
    greeting,
    "",
    `Your ${input.shopName} counter password was just changed.`,
    "If this was you, no further action is needed.",
    "If you did not change it, use Reset again to get a new emailed code, or tell the shop owner.",
    "",
    "BaatKhata never sends passwords or OTPs by SMS.",
  ].join("\n");
  const html = `
    <div style="font-family: system-ui, sans-serif; line-height: 1.45; color: #1a1a1a;">
      <p>${escapeHtml(greeting)}</p>
      <p>Your <strong>${escapeHtml(input.shopName)}</strong> counter password was just changed.</p>
      <p>If this was you, no further action is needed.</p>
      <p>If you did not change it, use <strong>Reset</strong> to get a new emailed code, or tell the shop owner.</p>
      <p style="color:#555;font-size:0.9em;">BaatKhata never sends passwords or OTPs by SMS.</p>
    </div>
  `.trim();
  return { subject, text, html };
}

export type PasswordResetCodeInput = PasswordResetEmailInput & { code: string; ttlMinutes: number };

/** The one-time reset code email. The code is a secret: never log or persist this body. */
export function buildPasswordResetCodeMessage(input: PasswordResetCodeInput): {
  subject: string;
  text: string;
  html: string;
} {
  const subject = `${input.shopName} password reset code`;
  const greeting = input.customerName ? `Hi ${input.customerName},` : "Hi,";
  const text = [
    greeting,
    "",
    `Your ${input.shopName} counter password reset code is:`,
    "",
    input.code,
    "",
    `It works once and expires in ${input.ttlMinutes} minutes.`,
    "If you did not ask for this, ignore this email. Your password stays the same.",
  ].join("\n");
  const html = `
    <div style="font-family: system-ui, sans-serif; line-height: 1.45; color: #1a1a1a;">
      <p>${escapeHtml(greeting)}</p>
      <p>Your <strong>${escapeHtml(input.shopName)}</strong> counter password reset code is:</p>
      <p style="font-size:1.4em;letter-spacing:0.08em;"><strong>${escapeHtml(input.code)}</strong></p>
      <p>It works once and expires in ${input.ttlMinutes} minutes.</p>
      <p style="color:#555;font-size:0.9em;">If you did not ask for this, ignore this email. Your password stays the same.</p>
    </div>
  `.trim();
  return { subject, text, html };
}

/** Send the reset code. The code is not written to action_log. */
export async function sendPasswordResetCodeEmail(input: PasswordResetCodeInput): Promise<MailSendResult> {
  const email = input.customerEmail.trim().toLowerCase();
  if (!email) return { ok: false, reason: "no_recipient" };
  if (!mailConfigured()) {
    const skipped = { ok: false as const, reason: "not_configured" as const };
    await logTrustAction(input.shopId, "password_reset_code_skipped", {
      customer_id: input.customerId,
      ...resultMeta(skipped),
    });
    return skipped;
  }
  const message = buildPasswordResetCodeMessage({ ...input, customerEmail: email });
  const result = await sendMail({ to: email, ...message });
  await logTrustAction(input.shopId, result.ok ? "password_reset_code_sent" : "password_reset_code_failed", {
    customer_id: input.customerId,
    ...resultMeta(result),
  });
  return result;
}

/**
 * Email a receipt after successful counter/UPI payment choice.
 * Soft-fails when mail is unset, customer has no email (bot peer), or the provider errors.
 */
export async function sendOrderReceiptEmail(input: OrderReceiptInput): Promise<MailSendResult> {
  const email = input.customerEmail?.trim().toLowerCase() || "";
  if (!email) {
    const skipped = { ok: false as const, reason: "no_recipient" as const };
    await logTrustAction(input.shopId, "receipt_email_skipped", {
      order_id: input.orderId,
      customer_id: input.customerId,
      pay_method: input.payMethod,
      ...resultMeta(skipped),
    });
    return skipped;
  }
  if (!mailConfigured()) {
    const skipped = { ok: false as const, reason: "not_configured" as const };
    await logTrustAction(input.shopId, "receipt_email_skipped", {
      order_id: input.orderId,
      customer_id: input.customerId,
      email,
      pay_method: input.payMethod,
      ...resultMeta(skipped),
    });
    return skipped;
  }

  const message = buildOrderReceiptMessage({ ...input, customerEmail: email });
  const result = await sendMail({ to: email, ...message });
  await logTrustAction(
    input.shopId,
    result.ok ? "receipt_email_sent" : "receipt_email_failed",
    {
      order_id: input.orderId,
      customer_id: input.customerId,
      email,
      pay_method: input.payMethod,
      total_paise: input.totalPaise,
      ...resultMeta(result),
    },
  );
  if (!result.ok) {
    console.error("receipt email soft-fail", result.reason, result.detail ?? "");
  }
  return result;
}

/**
 * Notify the account email after a successful phone-proof password reset.
 * Soft-fails — reset itself already committed.
 */
export async function sendPasswordResetNoticeEmail(input: PasswordResetEmailInput): Promise<MailSendResult> {
  const email = input.customerEmail.trim().toLowerCase();
  if (!email) {
    return { ok: false, reason: "no_recipient" };
  }
  if (!mailConfigured()) {
    const skipped = { ok: false as const, reason: "not_configured" as const };
    await logTrustAction(input.shopId, "password_reset_email_skipped", {
      customer_id: input.customerId,
      email,
      ...resultMeta(skipped),
    });
    return skipped;
  }

  const message = buildPasswordResetNotice({ ...input, customerEmail: email });
  const result = await sendMail({ to: email, ...message });
  await logTrustAction(
    input.shopId,
    result.ok ? "password_reset_email_sent" : "password_reset_email_failed",
    {
      customer_id: input.customerId,
      email,
      ...resultMeta(result),
    },
  );
  if (!result.ok) {
    console.error("password reset email soft-fail", result.reason, result.detail ?? "");
  }
  return result;
}

/** Load customer email/name for an order when present (web accounts). */
export async function loadCustomerEmailForOrder(
  customerId: string | null | undefined,
): Promise<{ email: string | null; name: string | null }> {
  if (!customerId) return { email: null, name: null };
  const found = await getPool().query(
    `SELECT email, name FROM customers WHERE id = $1 LIMIT 1`,
    [customerId],
  );
  if (found.rows.length === 0) return { email: null, name: null };
  const row = found.rows[0];
  return {
    email: isReachableEmail(row.email) ? String(row.email).trim().toLowerCase() : null,
    name: typeof row.name === "string" && row.name.trim() ? row.name.trim() : null,
  };
}
