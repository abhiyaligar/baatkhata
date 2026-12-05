/**
 * Owner AI daily brief: get_daily_brief is a read-only preview of the same brief the scheduler sends
 * (lib/daily-brief.ts). It sends nothing and writes nothing. Sending is send_owner_summary, after Confirm.
 */
import type { ChatToolCall, ChatToolDefinition } from "./sie";
import { parseChatLanguagePreference } from "./chat-language-preference";
import { briefSummarySentence, buildBriefData, renderBrief } from "./daily-brief";
import { getPool } from "./db";

export const OWNER_BRIEF_TOOLS: ChatToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "get_daily_brief",
      description:
        "Preview the owner's daily brief ('daily brief', 'morning brief', 'aaj ka brief', 'subah ka summary', 'kal ka hisaab'): yesterday's sales, margin, low stock, reorder drafts, udhaar to collect, vendor dues. Read-only: nothing is sent. Quote summary_sentence and show text as it is. To send it, use send_owner_summary.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
];

export const BRIEF_TOOL_NAMES: readonly string[] = OWNER_BRIEF_TOOLS.map((tool) => tool.function.name);

export const BRIEF_SYSTEM_ADDON = `Daily brief (daily brief, morning brief, aaj ka brief, subah ka summary, kal ka hisaab): get_daily_brief returns the ready brief text and a summary_sentence. Show the text as it is and never recompute its numbers. It does not send anything; to send it, call send_owner_summary.`;

type BriefToolResult = { ok: boolean; content: string; summary: string };

export async function getDailyBriefTool(shopId: string): Promise<BriefToolResult> {
  const data = await buildBriefData(shopId);
  const row = await getPool().query(`SELECT owner_language FROM shops WHERE id = $1`, [shopId]);
  const language = parseChatLanguagePreference(row.rows[0]?.owner_language, "hi");
  const text = renderBrief(data, language);
  const sentence = briefSummarySentence(data);
  return {
    ok: true,
    content: JSON.stringify({
      text,
      brief_day: data.day,
      orders: data.sales.order_count,
      sales_paise: data.sales.value_paise,
      udhaar_paise: data.udhaar.total_paise,
      payables_paise: data.vendors.total_paise,
      sent: false,
      summary_sentence: sentence,
    }),
    summary: sentence,
  };
}

/** Run the brief tool; null when the name is not get_daily_brief. */
export async function tryRunBriefTool(shopId: string, call: ChatToolCall): Promise<BriefToolResult | null> {
  if (call.function.name !== "get_daily_brief") return null;
  return getDailyBriefTool(shopId);
}
