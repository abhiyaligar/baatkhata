/**
 * Owner AI udhaar write steps, run only after the owner pressed Confirm (confirm_pending_action),
 * the same way adjust_stock is. Proposals live in lib/owner-assistant-actions.ts.
 */
import { formatPaiseDisplay } from "./analytics";
import { getPool } from "./db";
import type { OpsToolResult, PendingOwnerStep } from "./owner-assistant-ops";
import { addCredit, getBalance, recordPayment, type UdhaarMethod } from "./udhaar";
import { loadReminderTargets, pickReminderChannel, reminderSetup, sendReminderTo, udhaarReminderText } from "./udhaar-reminders";

export const UDHAAR_STEP_TOOLS = ["add_udhaar", "record_udhaar_payment", "send_udhaar_reminder"] as const;

function bad(message: string): OpsToolResult {
  return { ok: false, content: JSON.stringify({ error: message }), summary: message };
}

async function logAction(shopId: string, action: string, detail: Record<string, unknown>): Promise<void> {
  await getPool().query(`INSERT INTO action_log (shop_id, actor, action, detail) VALUES ($1, 'owner', $2, $3::jsonb)`, [
    shopId,
    action,
    JSON.stringify(detail),
  ]);
}

export async function runUdhaarStep(shopId: string, step: PendingOwnerStep): Promise<OpsToolResult> {
  const customerId = typeof step.args.customer_id === "string" ? step.args.customer_id : "";
  const name = typeof step.args.customer_name === "string" ? step.args.customer_name : "the customer";
  const amount = typeof step.args.amount_paise === "number" ? step.args.amount_paise : NaN;
  const note = typeof step.args.note === "string" ? step.args.note : null;

  if (step.tool === "add_udhaar") {
    if (!customerId || !Number.isInteger(amount) || amount <= 0) return bad("Invalid udhaar plan");
    const done = await addCredit(shopId, customerId, amount, { note: note ?? "Added by Owner AI", createdBy: "owner" });
    const line = `Added ${formatPaiseDisplay(amount)} udhaar for ${name}. They now owe ${formatPaiseDisplay(done.balance_paise)}`;
    return {
      ok: true,
      content: JSON.stringify({ entry_id: done.id, balance_paise: done.balance_paise, summary_sentence: `${line}.` }),
      summary: line,
      activity_line: line,
    };
  }

  if (step.tool === "record_udhaar_payment") {
    const method: UdhaarMethod | null = step.args.method === "upi" ? "upi" : step.args.method === "cash" ? "cash" : null;
    if (!customerId || !Number.isInteger(amount) || amount <= 0 || !method) return bad("Invalid udhaar payment plan");
    try {
      const done = await recordPayment(shopId, customerId, amount, method, { note: note ?? "Recorded by Owner AI", createdBy: "owner" });
      const line = `Recorded ${formatPaiseDisplay(amount)} ${method} from ${name}. They now owe ${formatPaiseDisplay(done.balance_paise)}`;
      return {
        ok: true,
        content: JSON.stringify({ entry_id: done.id, balance_paise: done.balance_paise, summary_sentence: `${line}.` }),
        summary: line,
        activity_line: line,
      };
    } catch (err) {
      return bad(err instanceof Error ? err.message : "Payment was not recorded");
    }
  }

  // send_udhaar_reminder
  const ids = Array.isArray(step.args.customer_ids) ? step.args.customer_ids.filter((id): id is string => typeof id === "string") : [];
  if (ids.length === 0) return bad("Invalid reminder plan");
  const shop = await getPool().query(`SELECT name FROM shops WHERE id = $1`, [shopId]);
  const shopName = String(shop.rows[0]?.name ?? "Your shop");
  const setup = reminderSetup();
  const targets = await loadReminderTargets(shopId, ids);
  const sent: string[] = [];
  const unreachable: string[] = [];
  const failed: string[] = [];
  const settled: string[] = [];
  for (const target of targets) {
    const balance = (await getBalance(shopId, target.id)).balance_paise;
    if (balance <= 0) {
      settled.push(target.name);
      continue;
    }
    const channel = pickReminderChannel(target, setup);
    if (!channel) {
      unreachable.push(target.name);
      continue;
    }
    try {
      await sendReminderTo(target, channel, udhaarReminderText({ name: target.name, balancePaise: balance, shopName, language: target.language }), shopName);
      sent.push(target.name);
      await logAction(shopId, "udhaar_reminder_sent", { customer_id: target.id, channel, balance_paise: balance });
    } catch (err) {
      failed.push(`${target.name} (${err instanceof Error ? err.message : "send failed"})`);
    }
  }
  const parts = [`Sent udhaar reminder to ${sent.length} customer${sent.length === 1 ? "" : "s"}`];
  if (unreachable.length > 0) parts.push(`no channel for ${unreachable.join(", ")}`);
  if (failed.length > 0) parts.push(`failed for ${failed.join(", ")}`);
  if (settled.length > 0) parts.push(`already settled: ${settled.join(", ")}`);
  const line = parts.join("; ");
  const ok = sent.length > 0;
  return {
    ok,
    content: JSON.stringify({ sent, unreachable, failed, settled, summary_sentence: `${line}.` }),
    summary: line,
    activity_line: ok ? line : null,
    recovery: ok ? null : { kind: "tool_failure", tool: "send_udhaar_reminder", message: line, can_retry: failed.length > 0 },
  };
}
