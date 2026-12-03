import { parseChannel, parseTelegramChatId, type ShopChannel } from "./channels";

export type VendorFields = {
  name: string;
  leadTimeDays: number;
  phone: string | null;
  notes: string | null;
  active: boolean;
  preferredChannel: ShopChannel;
  telegramChatId: string | null;
};

export function parseVendor(body: Record<string, unknown>, partial: boolean): Partial<VendorFields> & { name?: string } {
  const out: Partial<VendorFields> = {};
  if (!partial || "name" in body) {
    if (typeof body.name !== "string" || body.name.trim().length < 1 || body.name.trim().length > 80) {
      throw new Error("Vendor name must be 1 to 80 characters.");
    }
    out.name = body.name.trim();
  }
  if (!partial || "lead_time_days" in body) {
    const lead = body.lead_time_days;
    if (typeof lead !== "number" || !Number.isInteger(lead) || lead < 0 || lead > 365) {
      throw new Error("lead_time_days must be a whole number from 0 to 365.");
    }
    out.leadTimeDays = lead;
  }
  if (!partial || "phone" in body) {
    out.phone = optionalText(body.phone, 20, "phone");
  }
  if (!partial || "notes" in body) {
    out.notes = optionalText(body.notes, 500, "notes");
  }
  if (!partial || "preferred_channel" in body) {
    try {
      out.preferredChannel = parseChannel(body.preferred_channel ?? "none");
    } catch {
      throw new Error("preferred_channel must be none, whatsapp, or telegram");
    }
  } else if (!partial) {
    out.preferredChannel = "none";
  }
  if (!partial || "telegram_chat_id" in body) {
    try {
      out.telegramChatId = parseTelegramChatId(body.telegram_chat_id);
    } catch (err) {
      throw new Error(err instanceof Error ? err.message : "telegram_chat_id must be a numeric chat id");
    }
  }
  if ("active" in body) {
    if (typeof body.active !== "boolean") throw new Error("active must be true or false.");
    out.active = body.active;
  } else if (!partial) {
    out.active = true;
  }
  return out;
}

function optionalText(value: unknown, max: number, label: string): string | null {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || value.trim().length > max) {
    throw new Error(`${label} must be at most ${max} characters.`);
  }
  return value.trim();
}
