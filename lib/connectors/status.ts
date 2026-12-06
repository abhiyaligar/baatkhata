/** Connector status cards, derived from the same code the Health tab uses. Never returns secret values. */
import { channelEnv, telegramInboundGap, whatsappInboundGap } from "../channels";
import { mailStatus } from "../mail";
import { googleSheetsConfig } from "./google-sheets";

export type ConnectorState = "connected" | "ready" | "limited" | "needs_setup" | "coming_soon";

export type ConnectorStatus = { id: string; name: string; state: ConnectorState; label: string; note: string };

const LABELS: Record<ConnectorState, string> = {
  connected: "Connected",
  ready: "Ready",
  limited: "Limited",
  needs_setup: "Needs keys",
  coming_soon: "Coming soon",
};

function card(id: string, name: string, state: ConnectorState, note: string, label?: string): ConnectorStatus {
  return { id, name, state, label: label ?? LABELS[state], note };
}

export function connectorStatuses(): ConnectorStatus[] {
  const env = channelEnv();
  const tgGap = telegramInboundGap();
  const waGap = whatsappInboundGap();
  const mail = mailStatus();
  const sheets = googleSheetsConfig();
  return [
    card("telegram", "Telegram", tgGap ? "needs_setup" : "connected", tgGap ?? "Bot token is set on the server."),
    card("whatsapp", "WhatsApp", !env.whatsapp ? "needs_setup" : waGap ? "limited" : "connected", waGap ?? "WhatsApp Cloud keys are set on the server."),
    card(
      "email",
      "Email",
      !mail.configured ? "needs_setup" : mail.onboarding_from ? "limited" : "ready",
      mail.gap ?? "Mail provider and From address are set.",
      !mail.configured ? "Needs setup" : mail.onboarding_from ? "Limited (needs domain)" : "Ready",
    ),
    card("excel", "Excel / CSV", "ready", "Export stock, sales, udhaar, vendors and orders. Import products from a file."),
    card("tally", "Tally", "ready", "Download voucher XML or a day-book CSV. Ledger names are editable."),
    card("khatabook", "Khatabook / OkCredit", "ready", "Import an udhaar ledger file. Their export formats are unconfirmed, so map the columns by hand if the guess is wrong."),
    card("google_sheets", "Google Sheets", sheets.config ? "connected" : "needs_setup", sheets.gap ?? "Service account and sheet id are set."),
    card("razorpay", "Razorpay", "coming_soon", "Needs a Razorpay account and API keys."),
    card("phonepe", "PhonePe for Business", "coming_soon", "Needs a merchant account and API access."),
    card("paytm", "Paytm for Business", "coming_soon", "Needs a merchant account and API access."),
    card("gpay", "Google Pay for Business", "coming_soon", "Needs a merchant account and API access."),
    card("ondc", "ONDC", "coming_soon", "Needs seller network onboarding."),
    card("google_business", "Google Business Profile", "coming_soon", "Needs Google Business API access."),
  ];
}
