/**
 * Optional outbound email (receipts, password-reset notice, vendor PO drafts).
 * Soft-fails when secrets are unset or the provider errors — callers decide whether to require send.
 *
 * Required to send:
 * - MAIL_FROM (or EMAIL_FROM)
 * - and one of: RESEND_API_KEY | SENDGRID_API_KEY
 *
 * Resend's `onboarding@resend.dev` From only reaches the account owner and Resend test
 * inboxes. Health / Owner Channels still report configured + a `gap` so the limit is
 * visible; sends keep soft-failing via Activity (`receipt_email_*` / `vendor_email_*`).
 */

export type MailSendResult =
  | { ok: true; provider: "resend" | "sendgrid"; id?: string }
  | { ok: false; reason: "not_configured" | "no_recipient" | "provider_error"; detail?: string };

export type MailMessage = {
  to: string;
  subject: string;
  text: string;
  html?: string;
};

export type MailEnv = {
  resend: boolean;
  sendgrid: boolean;
  from: boolean;
  outboundReady: boolean;
  onboardingFrom: boolean;
  gap: string | null;
};

/** Operator-facing copy when MAIL_FROM is still Resend's shared onboarding sender. */
export const RESEND_ONBOARDING_FROM_GAP =
  "Resend onboarding From only reaches account/test inboxes. Verify a domain in Resend, then set MAIL_FROM to an address on that domain.";

function trimEnv(name: string): string {
  return process.env[name]?.trim() ?? "";
}

function fromEmailOnly(from: string): string {
  const match = from.match(/<([^>]+)>/);
  return (match?.[1] ?? from).trim();
}

/** True when From is Resend's shared onboarding address (any display-name form). */
export function isResendOnboardingFrom(from: string): boolean {
  const email = fromEmailOnly(from).toLowerCase();
  return email === "onboarding@resend.dev" || email.endsWith("@resend.dev");
}

export function mailFromAddress(): string {
  return trimEnv("MAIL_FROM") || trimEnv("EMAIL_FROM");
}

export function mailConfigured(): boolean {
  if (!mailFromAddress()) return false;
  return Boolean(trimEnv("RESEND_API_KEY") || trimEnv("SENDGRID_API_KEY"));
}

/** Public status only — never returns secret values. */
export function mailStatus(): {
  configured: boolean;
  from_set: boolean;
  resend: boolean;
  sendgrid: boolean;
  onboarding_from: boolean;
  gap: string | null;
} {
  const from = mailFromAddress();
  const fromSet = Boolean(from);
  const resend = Boolean(trimEnv("RESEND_API_KEY"));
  const sendgrid = Boolean(trimEnv("SENDGRID_API_KEY"));
  const configured = fromSet && (resend || sendgrid);
  const onboardingFrom = fromSet && isResendOnboardingFrom(from);
  let gap: string | null = null;
  if (!configured) {
    if (!fromSet) gap = "Set MAIL_FROM (or EMAIL_FROM) on the server.";
    else gap = "Set RESEND_API_KEY or SENDGRID_API_KEY on the server.";
  } else if (onboardingFrom) {
    // Keys work for limited test sends; surface the domain limit so Owner/health are not silent.
    gap = RESEND_ONBOARDING_FROM_GAP;
  }
  return {
    configured,
    from_set: fromSet,
    resend,
    sendgrid,
    onboarding_from: onboardingFrom,
    gap,
  };
}

/** Compact env flags for Owner channel / vendor PO UI. */
export function mailEnv(): MailEnv {
  const status = mailStatus();
  return {
    resend: status.resend,
    sendgrid: status.sendgrid,
    from: status.from_set,
    outboundReady: status.configured,
    onboardingFrom: status.onboarding_from,
    gap: status.gap,
  };
}

/** Why mail is incomplete or domain-limited. Never echoes secrets. */
export function mailGap(): string | null {
  return mailStatus().gap;
}

function scrub(text: string): string {
  return text
    .replace(/Bearer\s+[A-Za-z0-9._\-]+/gi, "Bearer [redacted]")
    .replace(/\bSG\.[A-Za-z0-9_\-]+/g, "[redacted]")
    .replace(/\bre_[A-Za-z0-9]+/g, "[redacted]")
    .slice(0, 300);
}

async function sendViaResend(message: MailMessage, from: string, apiKey: string): Promise<MailSendResult> {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: [message.to],
      subject: message.subject,
      text: message.text,
      html: message.html ?? undefined,
    }),
  });
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    const errMsg =
      body && typeof body.message === "string"
        ? body.message
        : body && typeof body.name === "string"
          ? body.name
          : `HTTP ${res.status}`;
    return { ok: false, reason: "provider_error", detail: scrub(errMsg) };
  }
  const id = body && typeof body.id === "string" ? body.id : undefined;
  return { ok: true, provider: "resend", id };
}

async function sendViaSendgrid(message: MailMessage, from: string, apiKey: string): Promise<MailSendResult> {
  const res = await fetch("https://api.sendgrid.com/v3/mail/send", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      personalizations: [{ to: [{ email: message.to }] }],
      from: { email: fromEmailOnly(from), name: "BaatKhata" },
      subject: message.subject,
      content: [
        { type: "text/plain", value: message.text },
        ...(message.html ? [{ type: "text/html", value: message.html }] : []),
      ],
    }),
  });
  if (res.status >= 200 && res.status < 300) {
    return { ok: true, provider: "sendgrid" };
  }
  const raw = await res.text().catch(() => "");
  return { ok: false, reason: "provider_error", detail: scrub(raw || `HTTP ${res.status}`) };
}

/**
 * Send one email. Never throws for missing config or provider failures.
 */
export async function sendMail(message: MailMessage): Promise<MailSendResult> {
  const to = typeof message.to === "string" ? message.to.trim().toLowerCase() : "";
  if (!to || !to.includes("@")) return { ok: false, reason: "no_recipient" };

  const from = mailFromAddress();
  const resendKey = trimEnv("RESEND_API_KEY");
  const sendgridKey = trimEnv("SENDGRID_API_KEY");

  if (!from || (!resendKey && !sendgridKey)) {
    return { ok: false, reason: "not_configured" };
  }

  try {
    if (resendKey) return await sendViaResend(message, from, resendKey);
    return await sendViaSendgrid(message, from, sendgridKey);
  } catch (err) {
    const detail = err instanceof Error ? scrub(err.message) : "send failed";
    console.error("mail send failed", detail);
    return { ok: false, reason: "provider_error", detail };
  }
}

/**
 * Send a plain-text vendor PO.
 * Throws a short operator message on missing config or provider failure (for requireSend paths).
 */
export async function sendVendorEmail(input: {
  to: string;
  subject: string;
  text: string;
}): Promise<{ id: string | null }> {
  const to = input.to.trim();
  if (!to) throw new Error("Vendor email is required before sending a PO.");
  const result = await sendMail({
    to,
    subject: input.subject.slice(0, 200),
    text: input.text,
  });
  if (result.ok) return { id: result.id ?? null };
  if (result.reason === "not_configured") {
    throw new Error(mailGap() ?? "Email is not configured on the server.");
  }
  if (result.reason === "no_recipient") {
    throw new Error("Vendor email is required before sending a PO.");
  }
  throw new Error(`Email: ${result.detail ?? "provider did not accept the PO."}`);
}
