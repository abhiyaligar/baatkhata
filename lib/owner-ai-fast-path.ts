/**
 * Owner AI tier-1 fast path.
 *
 * Runs ONE read-only owner tool (the same tool functions runTool dispatches to in owner-assistant.ts, no SQL
 * of its own) and writes the reply from the tool's structured result fields using a per-language template.
 * No model call. Every number in the reply is copied from the tool result. If the tool fails or returns a
 * shape this file does not expect, runFastPath returns null and the caller sends the question to the model.
 *
 * NEEDS NATIVE-SPEAKER REVIEW: every non-English template below (hinglish, hi, kn, kanglish, ta, tanglish, te,
 * telgish, ml, malayalish) was written without a native reviewer. Wording is deliberately plain and uses
 * "label: value" phrasing to avoid plural and grammar rules.
 *
 * Owner-only. Never import this from Counter (customer) code; tests enforce that.
 */
import { formatPaiseDisplay } from "./analytics";
import { exactSupport, type OwnerAiIntent, type OwnerAiPeriod, type OwnerAiRoute } from "./owner-ai-router";
import type { OwnerReplyLanguage } from "./owner-assistant-language";
import { tryRunActionTool } from "./owner-assistant-actions";
import { tryRunBriefTool } from "./owner-assistant-brief";
import { dailySalesTool, listStockAlertsTool } from "./owner-assistant-ops";
import { tryRunPricingTool } from "./owner-assistant-pricing";
import { tryRunReportTool } from "./owner-assistant-reports";
import { tryRunSalesTool } from "./owner-assistant-sales";
import { tryRunVendorPayablesTool } from "./owner-assistant-vendor-payables";
import { listProducts } from "./products";
import type { ChatToolCall } from "./sie";

/** The tools the fast path may call. Every one must be in OWNER_ONLY_TOOL_NAMES (a test checks). */
export const FAST_PATH_TOOL_NAMES = [
  "daily_sales",
  "sales_period",
  "compare_sales_days",
  "margin_report",
  "best_margin_items",
  "list_stock_alerts",
  "udhaar_balances",
  "vendor_dues",
  "payables_vs_receivables",
  "top_customers",
  "sales_by_hour",
  "slow_movers",
  "clearance_suggestions",
  "get_daily_brief",
  "list_skus",
  "list_orders",
  "estimate_reorder_cost",
] as const;

export type FastPathToolName = (typeof FAST_PATH_TOOL_NAMES)[number];

export type FastPathResult = {
  message: string;
  tool: FastPathToolName;
  summary: string;
  suggestions: Array<{ label: string; text: string }>;
};

type ToolOut = { ok: boolean; content: string; summary: string };
type Json = Record<string, unknown>;

// ---------------------------------------------------------------------------
// Templates

type Dict = {
  today: string;
  yesterday: string;
  d7: string;
  d30: string;
  /** Chip label and the text a chip sends. The text must route back to tier 1 as sales for that period. */
  chip7: { label: string; text: string };
  chip30: { label: string; text: string };
  sales: string; // {p} {value} {units} {orders} {orderValue}: value and units are sales_daily x price, orders and orderValue are counted orders
  compareMore: string; // {a} {b} {n} {ua} {ub}
  compareLess: string; // {a} {b} {n} {ua} {ub}
  compareSame: string; // {a} {b} {u}
  profit: string; // {p} {profit} {actual} {expenses} {margin} {revenue} {cost}
  estimateNote: string;
  bestMargin: string; // {p} {name} {pct} {name2} {profit}
  lowStock: string; // {n} {names}
  lowStockNone: string;
  udhaar: string; // {n} {total} {name} {amt}
  udhaarNone: string;
  vendorDues: string; // {n} {total} {overdue} {name} {amt}
  vendorDuesNone: string;
  lenaDena: string; // {pay} {od} {rec} {net}
  netPos: string; // {x}
  netNeg: string; // {x}
  netZero: string;
  topCustomer: string; // {p} {name} {n} {value}
  busiestHour: string; // {p} {range} {n} {value}
  slowMovers: string; // {n} {days}
  slowMoversNone: string; // {days}
  clearance: string; // {n} {days} {shown} {value}
  clearanceNone: string; // {days}
  brief: string; // {day} {orders} {sales} {udhaar} {payables}
  skuCount: string; // {n}
  ordersWaiting: string; // {p} {n} {total}
  reorderCost: string; // {total} {n} {vendors}
  reorderCostNone: string;
  noData: string; // {p}
};

// NEEDS NATIVE-SPEAKER REVIEW (all non-English entries).
const TEMPLATES: Record<OwnerReplyLanguage, Dict> = {
  en: {
    today: "Today",
    yesterday: "Yesterday",
    d7: "Last 7 days",
    d30: "Last 30 days",
    chip7: { label: "Last 7 days", text: "sales last 7 days" },
    chip30: { label: "Last 30 days", text: "sales last 30 days" },
    sales: "{p}: sales {value} ({units} units sold). Orders recorded: {orders}, worth {orderValue}.",
    compareMore: "{a} vs {b}: units sold {ua} vs {ub}. {a} sold {n} more units.",
    compareLess: "{a} vs {b}: units sold {ua} vs {ub}. {a} sold {n} fewer units.",
    compareSame: "{a} vs {b}: both sold {u} units.",
    profit: "{p}: Counter profit {profit}, Actual profit {actual} (after expenses {expenses}), margin {margin}%, revenue {revenue}, cost {cost}.",
    estimateNote: "Some costs are estimates.",
    bestMargin: "{p}: best margin is {name} at {pct}%. Most profit: {name2}, {profit}.",
    lowStock: "Stock alerts: {n}. Most urgent: {names}.",
    lowStockNone: "No stock alerts right now.",
    udhaar: "Udhaar: {n} customers owe {total} in total. Biggest: {name}, {amt}.",
    udhaarNone: "No customer owes anything.",
    vendorDues: "Vendor dues: {n} vendors, {total} in total, {overdue} overdue. Biggest: {name}, {amt}.",
    vendorDuesNone: "You owe no vendor anything.",
    lenaDena: "You owe vendors {pay} ({od} overdue). Customers owe you {rec}. {net}",
    netPos: "Net: customers owe you {x} more.",
    netNeg: "Net: you owe {x} more than customers owe you.",
    netZero: "Net: equal.",
    topCustomer: "{p}: top customer {name}, orders {n}, worth {value}.",
    busiestHour: "{p}: busiest hour {range}, orders {n}, worth {value}.",
    slowMovers: "Items with no sales in the last {days} days: {n}.",
    slowMoversNone: "Every active item sold at least once in the last {days} days.",
    clearance: "Items with stock and no sales in {days} days: {n}. The {shown} listed tie up {value}.",
    clearanceNone: "No item with stock went unsold in the last {days} days.",
    brief: "Brief for {day}: orders {orders}, sales {sales}. Customers owe you {udhaar}. You owe vendors {payables}.",
    skuCount: "Active SKUs: {n}.",
    ordersWaiting: "{p}: orders waiting for payment {n}, out of {total} orders.",
    reorderCost: "Estimated reorder cost: {total}, items {n}, vendors {vendors}.",
    reorderCostNone: "No open reorder drafts to price.",
    noData: "{p}: nothing to show.",
  },
  hinglish: {
    today: "Aaj",
    yesterday: "Kal",
    d7: "Pichhle 7 din",
    d30: "Pichhle 30 din",
    chip7: { label: "7 din", text: "7 din ki bikri" },
    chip30: { label: "30 din", text: "30 din ki bikri" },
    sales: "{p}: bikri {value} ({units} units bike). Orders recorded: {orders}, kul {orderValue}.",
    compareMore: "{a} vs {b}: bike units {ua} vs {ub}. {a} mein {n} units zyada bike.",
    compareLess: "{a} vs {b}: bike units {ua} vs {ub}. {a} mein {n} units kam bike.",
    compareSame: "{a} vs {b}: dono din {u} units bike.",
    profit: "{p}: Counter profit {profit}, Actual profit {actual} (kharcha {expenses} ke baad), margin {margin}%, revenue {revenue}, cost {cost}.",
    estimateNote: "Kuch cost andaza hain.",
    bestMargin: "{p}: sabse achha margin {name} ka hai, {pct}%. Sabse zyada munafa: {name2}, {profit}.",
    lowStock: "Stock alerts: {n}. Sabse zaroori: {names}.",
    lowStockNone: "Abhi koi stock alert nahi hai.",
    udhaar: "Udhaar: {n} customers ka total {total} baaki hai. Sabse bada: {name}, {amt}.",
    udhaarNone: "Kisi customer ka udhaar baaki nahi hai.",
    vendorDues: "Vendor dues: {n} vendors, total {total}, overdue {overdue}. Sabse bada: {name}, {amt}.",
    vendorDuesNone: "Kisi vendor ko kuch dena nahi hai.",
    lenaDena: "Vendors ko dena {pay} (overdue {od}). Customers se lena {rec}. {net}",
    netPos: "Net: customers se {x} zyada lena hai.",
    netNeg: "Net: customers se lena kam, vendors ko {x} zyada dena hai.",
    netZero: "Net: barabar.",
    topCustomer: "{p}: top customer {name}, orders {n}, value {value}.",
    busiestHour: "{p}: sabse busy ghanta {range}, orders {n}, value {value}.",
    slowMovers: "Pichhle {days} din mein bina bikri ke items: {n}.",
    slowMoversNone: "Har active item pichhle {days} din mein kam se kam ek baar bika.",
    clearance: "Stock hai par {days} din mein bika nahi: {n} items. Dikhaye gaye {shown} mein {value} atka hai.",
    clearanceNone: "Pichhle {days} din mein stock wala koi item unbika nahi hai.",
    brief: "{day} ka brief: orders {orders}, bikri {sales}. Customers se lena {udhaar}. Vendors ko dena {payables}.",
    skuCount: "Catalogue mein active SKUs: {n}.",
    ordersWaiting: "{p}: payment ke intezaar mein orders {n}, kul {total} orders mein se.",
    reorderCost: "Reorder ka andaza: {total}, items {n}, vendors {vendors}.",
    reorderCostNone: "Price karne ke liye koi open reorder draft nahi hai.",
    noData: "{p}: dikhane ko kuch nahi.",
  },
  hi: {
    today: "आज",
    yesterday: "कल",
    d7: "पिछले 7 दिन",
    d30: "पिछले 30 दिन",
    chip7: { label: "7 दिन", text: "7 दिन की बिक्री" },
    chip30: { label: "30 दिन", text: "30 दिन की बिक्री" },
    sales: "{p}: बिक्री {value} ({units} यूनिट बिकी)। दर्ज ऑर्डर: {orders}, कीमत {orderValue}।",
    compareMore: "{a} बनाम {b}: बिकी यूनिट {ua} बनाम {ub}। {a} में {n} यूनिट ज़्यादा बिकीं।",
    compareLess: "{a} बनाम {b}: बिकी यूनिट {ua} बनाम {ub}। {a} में {n} यूनिट कम बिकीं।",
    compareSame: "{a} बनाम {b}: दोनों दिन {u} यूनिट बिकीं।",
    profit: "{p}: काउंटर प्रॉफ़िट {profit}, एक्चुअल प्रॉफ़िट {actual} (खर्च {expenses} के बाद), मार्जिन {margin}%, रेवेन्यू {revenue}, लागत {cost}।",
    estimateNote: "कुछ लागत अनुमानित हैं।",
    bestMargin: "{p}: सबसे अच्छा मार्जिन {name} का है, {pct}%। सबसे ज़्यादा मुनाफ़ा: {name2}, {profit}।",
    lowStock: "स्टॉक अलर्ट: {n}। सबसे ज़रूरी: {names}।",
    lowStockNone: "अभी कोई स्टॉक अलर्ट नहीं है।",
    udhaar: "उधार: {n} ग्राहकों का कुल {total} बाकी है। सबसे बड़ा: {name}, {amt}।",
    udhaarNone: "किसी ग्राहक का उधार बाकी नहीं है।",
    vendorDues: "वेंडर देना: {n} वेंडर, कुल {total}, ओवरड्यू {overdue}। सबसे बड़ा: {name}, {amt}।",
    vendorDuesNone: "किसी वेंडर को कुछ देना नहीं है।",
    lenaDena: "वेंडर को देना {pay} (ओवरड्यू {od})। ग्राहकों से लेना {rec}। {net}",
    netPos: "नेट: ग्राहकों से {x} ज़्यादा लेना है।",
    netNeg: "नेट: वेंडर को {x} ज़्यादा देना है।",
    netZero: "नेट: बराबर।",
    topCustomer: "{p}: टॉप ग्राहक {name}, ऑर्डर {n}, कीमत {value}।",
    busiestHour: "{p}: सबसे व्यस्त घंटा {range}, ऑर्डर {n}, कीमत {value}।",
    slowMovers: "पिछले {days} दिन में बिना बिक्री के आइटम: {n}।",
    slowMoversNone: "हर सक्रिय आइटम पिछले {days} दिन में कम से कम एक बार बिका।",
    clearance: "स्टॉक है पर {days} दिन में बिका नहीं: {n} आइटम। दिखाए गए {shown} में {value} फँसा है।",
    clearanceNone: "पिछले {days} दिन में स्टॉक वाला कोई आइटम बिना बिके नहीं रहा।",
    brief: "{day} का ब्रीफ: ऑर्डर {orders}, बिक्री {sales}। ग्राहकों से लेना {udhaar}। वेंडर को देना {payables}।",
    skuCount: "सक्रिय SKU: {n}।",
    ordersWaiting: "{p}: भुगतान के इंतज़ार में ऑर्डर {n}, कुल {total} ऑर्डर में से।",
    reorderCost: "रीऑर्डर का अनुमान: {total}, आइटम {n}, वेंडर {vendors}।",
    reorderCostNone: "कीमत लगाने के लिए कोई खुला रीऑर्डर ड्राफ्ट नहीं है।",
    noData: "{p}: दिखाने को कुछ नहीं।",
  },
  kn: {
    today: "ಇಂದು",
    yesterday: "ನಿನ್ನೆ",
    d7: "ಕಳೆದ 7 ದಿನ",
    d30: "ಕಳೆದ 30 ದಿನ",
    chip7: { label: "7 ದಿನ", text: "7 ದಿನ ಮಾರಾಟ" },
    chip30: { label: "30 ದಿನ", text: "30 ದಿನ ಮಾರಾಟ" },
    sales: "{p}: ಮಾರಾಟ {value} ({units} ಯೂನಿಟ್ ಮಾರಾಟ). ದಾಖಲಾದ ಆರ್ಡರ್ಗಳು: {orders}, ಮೌಲ್ಯ {orderValue}.",
    compareMore: "{a} vs {b}: ಮಾರಾಟವಾದ ಯೂನಿಟ್ {ua} vs {ub}. {a} ರಂದು {n} ಯೂನಿಟ್ ಹೆಚ್ಚು ಮಾರಾಟವಾಯಿತು.",
    compareLess: "{a} vs {b}: ಮಾರಾಟವಾದ ಯೂನಿಟ್ {ua} vs {ub}. {a} ರಂದು {n} ಯೂನಿಟ್ ಕಡಿಮೆ ಮಾರಾಟವಾಯಿತು.",
    compareSame: "{a} vs {b}: ಎರಡೂ ದಿನ {u} ಯೂನಿಟ್ ಮಾರಾಟವಾಯಿತು.",
    profit: "{p}: ಕೌಂಟರ್ ಪ್ರಾಫಿಟ್ {profit}, ಆಕ್ಚುಯಲ್ ಪ್ರಾಫಿಟ್ {actual} (ಖರ್ಚು {expenses} ನಂತರ), ಮಾರ್ಜಿನ್ {margin}%, ಆದಾಯ {revenue}, ವೆಚ್ಚ {cost}.",
    estimateNote: "ಕೆಲವು ವೆಚ್ಚಗಳು ಅಂದಾಜು.",
    bestMargin: "{p}: ಉತ್ತಮ ಮಾರ್ಜಿನ್ {name}, {pct}%. ಹೆಚ್ಚು ಲಾಭ: {name2}, {profit}.",
    lowStock: "ಸ್ಟಾಕ್ ಎಚ್ಚರಿಕೆ: {n}. ತುರ್ತು: {names}.",
    lowStockNone: "ಈಗ ಯಾವ ಸ್ಟಾಕ್ ಎಚ್ಚರಿಕೆಯೂ ಇಲ್ಲ.",
    udhaar: "ಉದ್ರಿ: {n} ಗ್ರಾಹಕರಿಂದ ಒಟ್ಟು {total} ಬರಬೇಕು. ಅತಿ ಹೆಚ್ಚು: {name}, {amt}.",
    udhaarNone: "ಯಾವ ಗ್ರಾಹಕರೂ ಬಾಕಿ ಇಲ್ಲ.",
    vendorDues: "ವೆಂಡರ್ ಬಾಕಿ: {n} ವೆಂಡರ್, ಒಟ್ಟು {total}, ಮೀರಿದ್ದು {overdue}. ಅತಿ ಹೆಚ್ಚು: {name}, {amt}.",
    vendorDuesNone: "ಯಾವ ವೆಂಡರ್‌ಗೂ ಬಾಕಿ ಇಲ್ಲ.",
    lenaDena: "ವೆಂಡರ್‌ಗೆ ಕೊಡಬೇಕು {pay} (ಮೀರಿದ್ದು {od}). ಗ್ರಾಹಕರಿಂದ ಬರಬೇಕು {rec}. {net}",
    netPos: "ನಿವ್ವಳ: ಗ್ರಾಹಕರಿಂದ {x} ಹೆಚ್ಚು ಬರಬೇಕು.",
    netNeg: "ನಿವ್ವಳ: ವೆಂಡರ್‌ಗೆ {x} ಹೆಚ್ಚು ಕೊಡಬೇಕು.",
    netZero: "ನಿವ್ವಳ: ಸಮ.",
    topCustomer: "{p}: ಅಗ್ರ ಗ್ರಾಹಕ {name}, ಆರ್ಡರ್ {n}, ಮೌಲ್ಯ {value}.",
    busiestHour: "{p}: ಅತಿ ಬ್ಯುಸಿ ಗಂಟೆ {range}, ಆರ್ಡರ್ {n}, ಮೌಲ್ಯ {value}.",
    slowMovers: "ಕಳೆದ {days} ದಿನ ಮಾರಾಟವಾಗದ ಐಟಂಗಳು: {n}.",
    slowMoversNone: "ಪ್ರತಿ ಸಕ್ರಿಯ ಐಟಂ ಕಳೆದ {days} ದಿನದಲ್ಲಿ ಕನಿಷ್ಠ ಒಮ್ಮೆ ಮಾರಾಟವಾಗಿದೆ.",
    clearance: "ಸ್ಟಾಕ್ ಇದೆ ಆದರೆ {days} ದಿನ ಮಾರಾಟವಿಲ್ಲ: {n} ಐಟಂ. ತೋರಿಸಿದ {shown} ರಲ್ಲಿ {value} ಸಿಲುಕಿದೆ.",
    clearanceNone: "ಕಳೆದ {days} ದಿನ ಮಾರಾಟವಾಗದ ಸ್ಟಾಕ್ ಐಟಂ ಇಲ್ಲ.",
    brief: "{day} ಬ್ರೀಫ್: ಆರ್ಡರ್ {orders}, ಮಾರಾಟ {sales}. ಗ್ರಾಹಕರಿಂದ ಬರಬೇಕು {udhaar}. ವೆಂಡರ್‌ಗೆ ಕೊಡಬೇಕು {payables}.",
    skuCount: "ಸಕ್ರಿಯ SKU: {n}.",
    ordersWaiting: "{p}: ಪಾವತಿಗಾಗಿ ಕಾಯುತ್ತಿರುವ ಆರ್ಡರ್ {n}, ಒಟ್ಟು {total} ಆರ್ಡರ್‌ಗಳಲ್ಲಿ.",
    reorderCost: "ಮರುಆರ್ಡರ್ ಅಂದಾಜು: {total}, ಐಟಂ {n}, ವೆಂಡರ್ {vendors}.",
    reorderCostNone: "ಬೆಲೆ ಹಾಕಲು ಯಾವ ತೆರೆದ ಮರುಆರ್ಡರ್ ಡ್ರಾಫ್ಟ್ ಇಲ್ಲ.",
    noData: "{p}: ತೋರಿಸಲು ಏನೂ ಇಲ್ಲ.",
  },
  kanglish: {
    today: "Indu",
    yesterday: "Ninne",
    d7: "Kaleda 7 dina",
    d30: "Kaleda 30 dina",
    chip7: { label: "7 dina", text: "7 dina maraata" },
    chip30: { label: "30 dina", text: "30 dina maraata" },
    sales: "{p}: maraata {value} ({units} units maaraata). Dakhalaada orders: {orders}, moulya {orderValue}.",
    compareMore: "{a} vs {b}: maaraadada units {ua} vs {ub}. {a} ralli {n} units hechchu maaraatavaayitu.",
    compareLess: "{a} vs {b}: maaraadada units {ua} vs {ub}. {a} ralli {n} units kadime maaraatavaayitu.",
    compareSame: "{a} vs {b}: eradu dina {u} units maaraatavaayitu.",
    profit: "{p}: Counter profit {profit}, Actual profit {actual} (expenses {expenses} nantara), margin {margin}%, revenue {revenue}, kharchu {cost}.",
    estimateNote: "Kelavu cost andaaju.",
    bestMargin: "{p}: uttama margin {name}, {pct}%. Hechchu laabha: {name2}, {profit}.",
    lowStock: "Stock alerts: {n}. Turtu: {names}.",
    lowStockNone: "Eega yaavude stock alert illa.",
    udhaar: "Udri: {n} customers inda ottu {total} baakiide. Atihechchu: {name}, {amt}.",
    udhaarNone: "Yaava customer baaki illa.",
    vendorDues: "Vendor baaki: {n} vendors, ottu {total}, overdue {overdue}. Atihechchu: {name}, {amt}.",
    vendorDuesNone: "Yaava vendorgu baaki illa.",
    lenaDena: "Vendorge kodabeku {pay} (overdue {od}). Customers inda barabeku {rec}. {net}",
    netPos: "Net: customers inda {x} hechchu barabeku.",
    netNeg: "Net: vendorge {x} hechchu kodabeku.",
    netZero: "Net: sama.",
    topCustomer: "{p}: top customer {name}, orders {n}, value {value}.",
    busiestHour: "{p}: athi busy gante {range}, orders {n}, value {value}.",
    slowMovers: "Kaleda {days} dina maaraatavaagada items: {n}.",
    slowMoversNone: "Prati active item kaleda {days} dinadalli kanishtha ond sala maaraatavaagide.",
    clearance: "Stock ide aadare {days} dina maaraata illa: {n} items. Toorisida {shown} ralli {value} silukide.",
    clearanceNone: "Kaleda {days} dina maaraatavaagada stock item illa.",
    brief: "{day} brief: orders {orders}, maraata {sales}. Customers inda barabeku {udhaar}. Vendorge kodabeku {payables}.",
    skuCount: "Active SKU: {n}.",
    ordersWaiting: "{p}: payment kaayuttiruva orders {n}, ottu {total} orders alli.",
    reorderCost: "Reorder andaaju: {total}, items {n}, vendors {vendors}.",
    reorderCostNone: "Bele haakalu yaava open reorder draft illa.",
    noData: "{p}: toorisalu enu illa.",
  },
  ta: {
    today: "இன்று",
    yesterday: "நேற்று",
    d7: "கடந்த 7 நாட்கள்",
    d30: "கடந்த 30 நாட்கள்",
    chip7: { label: "7 நாட்கள்", text: "7 நாட்கள் விற்பனை" },
    chip30: { label: "30 நாட்கள்", text: "30 நாட்கள் விற்பனை" },
    sales: "{p}: விற்பனை {value} ({units} யூனிட் விற்பனை). பதிவான ஆர்டர்கள்: {orders}, மதிப்பு {orderValue}.",
    compareMore: "{a} vs {b}: விற்ற யூனிட்கள் {ua} vs {ub}. {a} அன்று {n} யூனிட் அதிகம் விற்றது.",
    compareLess: "{a} vs {b}: விற்ற யூனிட்கள் {ua} vs {ub}. {a} அன்று {n} யூனிட் குறைவாக விற்றது.",
    compareSame: "{a} vs {b}: இரண்டு நாளிலும் {u} யூனிட் விற்றது.",
    profit: "{p}: கவுண்டர் ப்ராஃபிட் {profit}, ஆக்சுவல் ப்ராஃபிட் {actual} (நடத்தும் செலவுகள் {expenses} பிறகு), மார்ஜின் {margin}%, வருவாய் {revenue}, செலவு {cost}.",
    estimateNote: "சில செலவுகள் மதிப்பீடு.",
    bestMargin: "{p}: சிறந்த மார்ஜின் {name}, {pct}%. அதிக லாபம்: {name2}, {profit}.",
    lowStock: "ஸ்டாக் எச்சரிக்கைகள்: {n}. முக்கியமானவை: {names}.",
    lowStockNone: "இப்போது ஸ்டாக் எச்சரிக்கை எதுவும் இல்லை.",
    udhaar: "கடன்: {n} வாடிக்கையாளர்களிடம் மொத்தம் {total} வர வேண்டும். அதிகம்: {name}, {amt}.",
    udhaarNone: "எந்த வாடிக்கையாளரும் பாக்கி இல்லை.",
    vendorDues: "வெண்டர் பாக்கி: {n} வெண்டர், மொத்தம் {total}, தாமதம் {overdue}. அதிகம்: {name}, {amt}.",
    vendorDuesNone: "எந்த வெண்டருக்கும் பாக்கி இல்லை.",
    lenaDena: "வெண்டர்களுக்கு கொடுக்க {pay} (தாமதம் {od}). வாடிக்கையாளர்களிடம் வாங்க {rec}. {net}",
    netPos: "நிகரம்: வாடிக்கையாளர்களிடம் {x} அதிகம் வர வேண்டும்.",
    netNeg: "நிகரம்: வெண்டர்களுக்கு {x} அதிகம் கொடுக்க வேண்டும்.",
    netZero: "நிகரம்: சமம்.",
    topCustomer: "{p}: முதல் வாடிக்கையாளர் {name}, ஆர்டர்கள் {n}, மதிப்பு {value}.",
    busiestHour: "{p}: மிகவும் பிஸியான மணி {range}, ஆர்டர்கள் {n}, மதிப்பு {value}.",
    slowMovers: "கடந்த {days} நாட்களில் விற்காத பொருட்கள்: {n}.",
    slowMoversNone: "ஒவ்வொரு செயலில் உள்ள பொருளும் கடந்த {days} நாட்களில் ஒருமுறையாவது விற்றது.",
    clearance: "ஸ்டாக் உள்ளது ஆனால் {days} நாட்களில் விற்கவில்லை: {n} பொருட்கள். காட்டிய {shown} இல் {value} முடங்கியுள்ளது.",
    clearanceNone: "கடந்த {days} நாட்களில் விற்காத ஸ்டாக் பொருள் இல்லை.",
    brief: "{day} சுருக்கம்: ஆர்டர்கள் {orders}, விற்பனை {sales}. வாடிக்கையாளர்களிடம் வாங்க {udhaar}. வெண்டர்களுக்கு கொடுக்க {payables}.",
    skuCount: "செயலில் உள்ள SKU: {n}.",
    ordersWaiting: "{p}: பணம் செலுத்த காத்திருக்கும் ஆர்டர்கள் {n}, மொத்தம் {total} ஆர்டர்களில்.",
    reorderCost: "மறுஆர்டர் மதிப்பீடு: {total}, பொருட்கள் {n}, வெண்டர்கள் {vendors}.",
    reorderCostNone: "விலை போட திறந்த மறுஆர்டர் வரைவு எதுவும் இல்லை.",
    noData: "{p}: காட்ட எதுவும் இல்லை.",
  },
  tanglish: {
    today: "Indru",
    yesterday: "Netru",
    d7: "Kadantha 7 naal",
    d30: "Kadantha 30 naal",
    chip7: { label: "7 naal", text: "7 naal virpanai" },
    chip30: { label: "30 naal", text: "30 naal virpanai" },
    sales: "{p}: virpanai {value} ({units} units virpanai). Pathivaana orders: {orders}, mathippu {orderValue}.",
    compareMore: "{a} vs {b}: vitra units {ua} vs {ub}. {a} anru {n} units athigam vitrathu.",
    compareLess: "{a} vs {b}: vitra units {ua} vs {ub}. {a} anru {n} units kuraivaaga vitrathu.",
    compareSame: "{a} vs {b}: rendu naalum {u} units vitrathu.",
    profit: "{p}: Counter profit {profit}, Actual profit {actual} (expenses {expenses} kazhichu), margin {margin}%, revenue {revenue}, selavu {cost}.",
    estimateNote: "Sila cost mathippeedu.",
    bestMargin: "{p}: sirandha margin {name}, {pct}%. Athiga laabam: {name2}, {profit}.",
    lowStock: "Stock alerts: {n}. Mukkiyamaanavai: {names}.",
    lowStockNone: "Ippo stock alert edhuvum illa.",
    udhaar: "Kadan: {n} customers kitta motham {total} vara vendum. Athigam: {name}, {amt}.",
    udhaarNone: "Entha customerum paakki illa.",
    vendorDues: "Vendor paakki: {n} vendors, motham {total}, overdue {overdue}. Athigam: {name}, {amt}.",
    vendorDuesNone: "Entha vendorukkum paakki illa.",
    lenaDena: "Vendorkku kodukka {pay} (overdue {od}). Customers kitta vaanga {rec}. {net}",
    netPos: "Net: customers kitta {x} athigam vara vendum.",
    netNeg: "Net: vendorkku {x} athigam kodukka vendum.",
    netZero: "Net: samam.",
    topCustomer: "{p}: top customer {name}, orders {n}, value {value}.",
    busiestHour: "{p}: romba busy neram {range}, orders {n}, value {value}.",
    slowMovers: "Kadantha {days} naalil virkaatha items: {n}.",
    slowMoversNone: "Ovvoru active itemum kadantha {days} naalil oru thadavaiyaavathu vitrathu.",
    clearance: "Stock irukku aana {days} naalil virkala: {n} items. Kaattiya {shown} il {value} mudangi irukku.",
    clearanceNone: "Kadantha {days} naalil virkaatha stock item illa.",
    brief: "{day} brief: orders {orders}, virpanai {sales}. Customers kitta vaanga {udhaar}. Vendorkku kodukka {payables}.",
    skuCount: "Active SKU: {n}.",
    ordersWaiting: "{p}: payment kaathirukkum orders {n}, motham {total} orders il.",
    reorderCost: "Reorder mathippeedu: {total}, items {n}, vendors {vendors}.",
    reorderCostNone: "Vilai pota open reorder draft edhuvum illa.",
    noData: "{p}: kaatta edhuvum illa.",
  },
  te: {
    today: "ఈరోజు",
    yesterday: "నిన్న",
    d7: "గత 7 రోజులు",
    d30: "గత 30 రోజులు",
    chip7: { label: "7 రోజులు", text: "7 రోజుల అమ్మకాలు" },
    chip30: { label: "30 రోజులు", text: "30 రోజుల అమ్మకాలు" },
    sales: "{p}: అమ్మకాలు {value} ({units} యూనిట్లు అమ్మకం). నమోదైన ఆర్డర్లు: {orders}, విలువ {orderValue}.",
    compareMore: "{a} vs {b}: అమ్మిన యూనిట్లు {ua} vs {ub}. {a} న {n} యూనిట్లు ఎక్కువ అమ్ముడయ్యాయి.",
    compareLess: "{a} vs {b}: అమ్మిన యూనిట్లు {ua} vs {ub}. {a} న {n} యూనిట్లు తక్కువ అమ్ముడయ్యాయి.",
    compareSame: "{a} vs {b}: రెండు రోజులూ {u} యూనిట్లు అమ్ముడయ్యాయి.",
    profit: "{p}: కౌంటర్ ప్రాఫిట్ {profit}, యాక్చువల్ ప్రాఫిట్ {actual} (ఖర్చులు {expenses} తర్వాత), మార్జిన్ {margin}%, ఆదాయం {revenue}, ఖర్చు {cost}.",
    estimateNote: "కొన్ని ఖర్చులు అంచనా.",
    bestMargin: "{p}: ఉత్తమ మార్జిన్ {name}, {pct}%. ఎక్కువ లాభం: {name2}, {profit}.",
    lowStock: "స్టాక్ హెచ్చరికలు: {n}. అత్యవసరం: {names}.",
    lowStockNone: "ప్రస్తుతం స్టాక్ హెచ్చరికలు లేవు.",
    udhaar: "అప్పు: {n} కస్టమర్ల నుంచి మొత్తం {total} రావాలి. ఎక్కువ: {name}, {amt}.",
    udhaarNone: "ఏ కస్టమర్ బాకీ లేరు.",
    vendorDues: "వెండర్ బాకీ: {n} వెండర్లు, మొత్తం {total}, గడువు దాటినది {overdue}. ఎక్కువ: {name}, {amt}.",
    vendorDuesNone: "ఏ వెండర్‌కూ బాకీ లేదు.",
    lenaDena: "వెండర్లకు ఇవ్వాలి {pay} (గడువు దాటినది {od}). కస్టమర్ల నుంచి రావాలి {rec}. {net}",
    netPos: "నికరం: కస్టమర్ల నుంచి {x} ఎక్కువ రావాలి.",
    netNeg: "నికరం: వెండర్లకు {x} ఎక్కువ ఇవ్వాలి.",
    netZero: "నికరం: సమానం.",
    topCustomer: "{p}: టాప్ కస్టమర్ {name}, ఆర్డర్లు {n}, విలువ {value}.",
    busiestHour: "{p}: అత్యంత రద్దీ గంట {range}, ఆర్డర్లు {n}, విలువ {value}.",
    slowMovers: "గత {days} రోజుల్లో అమ్మకం లేని ఐటమ్స్: {n}.",
    slowMoversNone: "ప్రతి యాక్టివ్ ఐటమ్ గత {days} రోజుల్లో కనీసం ఒకసారి అమ్ముడైంది.",
    clearance: "స్టాక్ ఉంది కానీ {days} రోజులు అమ్మకం లేదు: {n} ఐటమ్స్. చూపిన {shown} లో {value} నిలిచిపోయింది.",
    clearanceNone: "గత {days} రోజుల్లో అమ్ముడుపోని స్టాక్ ఐటమ్ లేదు.",
    brief: "{day} బ్రీఫ్: ఆర్డర్లు {orders}, అమ్మకాలు {sales}. కస్టమర్ల నుంచి రావాలి {udhaar}. వెండర్లకు ఇవ్వాలి {payables}.",
    skuCount: "యాక్టివ్ SKU: {n}.",
    ordersWaiting: "{p}: చెల్లింపు కోసం ఎదురుచూస్తున్న ఆర్డర్లు {n}, మొత్తం {total} ఆర్డర్లలో.",
    reorderCost: "రీఆర్డర్ అంచనా: {total}, ఐటమ్స్ {n}, వెండర్లు {vendors}.",
    reorderCostNone: "ధర వేయడానికి ఓపెన్ రీఆర్డర్ డ్రాఫ్ట్ లేదు.",
    noData: "{p}: చూపించడానికి ఏమీ లేదు.",
  },
  telgish: {
    today: "Ee roju",
    yesterday: "Ninna",
    d7: "Gatha 7 rojulu",
    d30: "Gatha 30 rojulu",
    chip7: { label: "7 rojulu", text: "7 rojula ammakalu" },
    chip30: { label: "30 rojulu", text: "30 rojula ammakalu" },
    sales: "{p}: ammakalu {value} ({units} units ammakam). Namodaina orders: {orders}, viluva {orderValue}.",
    compareMore: "{a} vs {b}: ammina units {ua} vs {ub}. {a} na {n} units ekkuva ammudayyayi.",
    compareLess: "{a} vs {b}: ammina units {ua} vs {ub}. {a} na {n} units takkuva ammudayyayi.",
    compareSame: "{a} vs {b}: rendu rojulu {u} units ammudayyayi.",
    profit: "{p}: Counter profit {profit}, Actual profit {actual} (expenses {expenses} tarvata), margin {margin}%, revenue {revenue}, kharchu {cost}.",
    estimateNote: "Konni costs anchana.",
    bestMargin: "{p}: uttama margin {name}, {pct}%. Ekkuva laabham: {name2}, {profit}.",
    lowStock: "Stock alerts: {n}. Atyavasaram: {names}.",
    lowStockNone: "Prastutam stock alerts levu.",
    udhaar: "Appu: {n} customers nunchi motham {total} ravali. Ekkuva: {name}, {amt}.",
    udhaarNone: "Ye customer baaki ledu.",
    vendorDues: "Vendor baaki: {n} vendors, motham {total}, overdue {overdue}. Ekkuva: {name}, {amt}.",
    vendorDuesNone: "Ye vendorkuu baaki ledu.",
    lenaDena: "Vendorlaku ivvali {pay} (overdue {od}). Customers nunchi ravali {rec}. {net}",
    netPos: "Net: customers nunchi {x} ekkuva ravali.",
    netNeg: "Net: vendorlaku {x} ekkuva ivvali.",
    netZero: "Net: samanam.",
    topCustomer: "{p}: top customer {name}, orders {n}, value {value}.",
    busiestHour: "{p}: atyanta busy ganta {range}, orders {n}, value {value}.",
    slowMovers: "Gatha {days} rojullo ammakam leni items: {n}.",
    slowMoversNone: "Prathi active item gatha {days} rojullo kanisam okasari ammudayindi.",
    clearance: "Stock undi kaani {days} rojulu ammakam ledu: {n} items. Chupina {shown} lo {value} nilichipoyindi.",
    clearanceNone: "Gatha {days} rojullo ammudupoleni stock item ledu.",
    brief: "{day} brief: orders {orders}, ammakalu {sales}. Customers nunchi ravali {udhaar}. Vendorlaku ivvali {payables}.",
    skuCount: "Active SKU: {n}.",
    ordersWaiting: "{p}: payment kosam eduruchustunna orders {n}, motham {total} orders lo.",
    reorderCost: "Reorder anchana: {total}, items {n}, vendors {vendors}.",
    reorderCostNone: "Dhara veyadaniki open reorder draft ledu.",
    noData: "{p}: chupinchadaniki emi ledu.",
  },
  ml: {
    today: "ഇന്ന്",
    yesterday: "ഇന്നലെ",
    d7: "കഴിഞ്ഞ 7 ദിവസം",
    d30: "കഴിഞ്ഞ 30 ദിവസം",
    chip7: { label: "7 ദിവസം", text: "7 ദിവസത്തെ വിൽപ്പന" },
    chip30: { label: "30 ദിവസം", text: "30 ദിവസത്തെ വിൽപ്പന" },
    sales: "{p}: വിൽപ്പന {value} ({units} യൂണിറ്റ് വിറ്റു). രേഖപ്പെടുത്തിയ ഓർഡറുകൾ: {orders}, മൂല്യം {orderValue}.",
    compareMore: "{a} vs {b}: വിറ്റ യൂണിറ്റുകൾ {ua} vs {ub}. {a} ൽ {n} യൂണിറ്റ് കൂടുതൽ വിറ്റു.",
    compareLess: "{a} vs {b}: വിറ്റ യൂണിറ്റുകൾ {ua} vs {ub}. {a} ൽ {n} യൂണിറ്റ് കുറവ് വിറ്റു.",
    compareSame: "{a} vs {b}: രണ്ടു ദിവസവും {u} യൂണിറ്റ് വിറ്റു.",
    profit: "{p}: കൗണ്ടർ പ്രോഫിറ്റ് {profit}, ആക്ച്വൽ പ്രോഫിറ്റ് {actual} (ചെലവുകൾ {expenses} കഴിഞ്ഞ്), മാർജിൻ {margin}%, വരുമാനം {revenue}, ചെലവ് {cost}.",
    estimateNote: "ചില ചെലവുകൾ ഏകദേശ കണക്കാണ്.",
    bestMargin: "{p}: മികച്ച മാർജിൻ {name}, {pct}%. കൂടുതൽ ലാഭം: {name2}, {profit}.",
    lowStock: "സ്റ്റോക്ക് മുന്നറിയിപ്പുകൾ: {n}. അടിയന്തരം: {names}.",
    lowStockNone: "ഇപ്പോൾ സ്റ്റോക്ക് മുന്നറിയിപ്പുകൾ ഇല്ല.",
    udhaar: "കടം: {n} ഉപഭോക്താക്കളിൽ നിന്ന് ആകെ {total} കിട്ടാനുണ്ട്. ഏറ്റവും കൂടുതൽ: {name}, {amt}.",
    udhaarNone: "ഒരു ഉപഭോക്താവിനും കടം ബാക്കിയില്ല.",
    vendorDues: "വെണ്ടർ ബാക്കി: {n} വെണ്ടർമാർ, ആകെ {total}, കാലാവധി കഴിഞ്ഞത് {overdue}. ഏറ്റവും കൂടുതൽ: {name}, {amt}.",
    vendorDuesNone: "ഒരു വെണ്ടർക്കും ബാക്കിയില്ല.",
    lenaDena: "വെണ്ടർമാർക്ക് കൊടുക്കാൻ {pay} (കാലാവധി കഴിഞ്ഞത് {od}). ഉപഭോക്താക്കളിൽ നിന്ന് കിട്ടാൻ {rec}. {net}",
    netPos: "അറ്റം: ഉപഭോക്താക്കളിൽ നിന്ന് {x} കൂടുതൽ കിട്ടാനുണ്ട്.",
    netNeg: "അറ്റം: വെണ്ടർമാർക്ക് {x} കൂടുതൽ കൊടുക്കാനുണ്ട്.",
    netZero: "അറ്റം: തുല്യം.",
    topCustomer: "{p}: മുൻനിര ഉപഭോക്താവ് {name}, ഓർഡറുകൾ {n}, മൂല്യം {value}.",
    busiestHour: "{p}: ഏറ്റവും തിരക്കുള്ള മണിക്കൂർ {range}, ഓർഡറുകൾ {n}, മൂല്യം {value}.",
    slowMovers: "കഴിഞ്ഞ {days} ദിവസം വിൽപ്പനയില്ലാത്ത ഇനങ്ങൾ: {n}.",
    slowMoversNone: "എല്ലാ സജീവ ഇനങ്ങളും കഴിഞ്ഞ {days} ദിവസത്തിൽ ഒരിക്കലെങ്കിലും വിറ്റു.",
    clearance: "സ്റ്റോക്ക് ഉണ്ട് പക്ഷേ {days} ദിവസം വിൽപ്പനയില്ല: {n} ഇനങ്ങൾ. കാണിച്ച {shown} ൽ {value} കുടുങ്ങിക്കിടക്കുന്നു.",
    clearanceNone: "കഴിഞ്ഞ {days} ദിവസം വിൽക്കാത്ത സ്റ്റോക്ക് ഇനം ഇല്ല.",
    brief: "{day} ബ്രീഫ്: ഓർഡറുകൾ {orders}, വിൽപ്പന {sales}. ഉപഭോക്താക്കളിൽ നിന്ന് കിട്ടാൻ {udhaar}. വെണ്ടർമാർക്ക് കൊടുക്കാൻ {payables}.",
    skuCount: "സജീവ SKU: {n}.",
    ordersWaiting: "{p}: പണമടയ്ക്കാൻ കാത്തിരിക്കുന്ന ഓർഡറുകൾ {n}, ആകെ {total} ഓർഡറുകളിൽ.",
    reorderCost: "റീഓർഡർ ഏകദേശ ചെലവ്: {total}, ഇനങ്ങൾ {n}, വെണ്ടർമാർ {vendors}.",
    reorderCostNone: "വില കണക്കാക്കാൻ തുറന്ന റീഓർഡർ ഡ്രാഫ്റ്റ് ഇല്ല.",
    noData: "{p}: കാണിക്കാൻ ഒന്നുമില്ല.",
  },
  malayalish: {
    today: "Innu",
    yesterday: "Innale",
    d7: "Kazhinja 7 divasam",
    d30: "Kazhinja 30 divasam",
    chip7: { label: "7 divasam", text: "7 divasathe vilpana" },
    chip30: { label: "30 divasam", text: "30 divasathe vilpana" },
    sales: "{p}: vilpana {value} ({units} units vittu). Rekhappeduthiya orders: {orders}, moolyam {orderValue}.",
    compareMore: "{a} vs {b}: vitta units {ua} vs {ub}. {a} il {n} units koodutal vittu.",
    compareLess: "{a} vs {b}: vitta units {ua} vs {ub}. {a} il {n} units kuravu vittu.",
    compareSame: "{a} vs {b}: randu divasavum {u} units vittu.",
    profit: "{p}: Counter profit {profit}, Actual profit {actual} (expenses {expenses} kazhinju), margin {margin}%, revenue {revenue}, chilavu {cost}.",
    estimateNote: "Chila chilavukal eakadesham aanu.",
    bestMargin: "{p}: mikacha margin {name}, {pct}%. Koodutal laabham: {name2}, {profit}.",
    lowStock: "Stock alerts: {n}. Adiyanthiram: {names}.",
    lowStockNone: "Ippol stock alert onnum illa.",
    udhaar: "Kadam: {n} customers il ninnu aake {total} kittanundu. Ettavum koodutal: {name}, {amt}.",
    udhaarNone: "Oru customerkkum kadam baakkiyilla.",
    vendorDues: "Vendor baakki: {n} vendors, aake {total}, overdue {overdue}. Ettavum koodutal: {name}, {amt}.",
    vendorDuesNone: "Oru vendorkkum baakkiyilla.",
    lenaDena: "Vendorkku kodukkaan {pay} (overdue {od}). Customers il ninnu kittaan {rec}. {net}",
    netPos: "Net: customers il ninnu {x} koodutal kittanundu.",
    netNeg: "Net: vendorkku {x} koodutal kodukkanundu.",
    netZero: "Net: thulyam.",
    topCustomer: "{p}: top customer {name}, orders {n}, value {value}.",
    busiestHour: "{p}: ettavum thirakkulla manikkoor {range}, orders {n}, value {value}.",
    slowMovers: "Kazhinja {days} divasam vilpanayillatha items: {n}.",
    slowMoversNone: "Ella active itemum kazhinja {days} divasathil orikkalenkilum vittu.",
    clearance: "Stock undu pakshe {days} divasam vilpanayilla: {n} items. Kaanicha {shown} il {value} kudungikkidakkunnu.",
    clearanceNone: "Kazhinja {days} divasam vilkkatha stock item illa.",
    brief: "{day} brief: orders {orders}, vilpana {sales}. Customers il ninnu kittaan {udhaar}. Vendorkku kodukkaan {payables}.",
    skuCount: "Active SKU: {n}.",
    ordersWaiting: "{p}: payment kaathirikkunna orders {n}, aake {total} orders il.",
    reorderCost: "Reorder eakadesha chilavu: {total}, items {n}, vendors {vendors}.",
    reorderCostNone: "Vila kanakkakkaan open reorder draft illa.",
    noData: "{p}: kaanikkaan onnumilla.",
  },
};

function fill(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => String(vars[key] ?? ""));
}

function periodLabel(dict: Dict, period: OwnerAiPeriod): string {
  return period === "today" ? dict.today : period === "yesterday" ? dict.yesterday : period === "7d" ? dict.d7 : dict.d30;
}

export function fastPathChips(language: OwnerReplyLanguage): Array<{ label: string; text: string }> {
  const dict = TEMPLATES[language];
  return [dict.chip7, dict.chip30].map((chip) => ({ label: chip.label, text: chip.text }));
}

/** Exposed for tests: the template set for a language. */
export function fastPathTemplates(language: OwnerReplyLanguage): Dict {
  return TEMPLATES[language];
}

// ---------------------------------------------------------------------------
// Tool calls

function toolCall(name: FastPathToolName, args: Json = {}): ChatToolCall {
  return { id: `fast_${name}`, type: "function", function: { name, arguments: JSON.stringify(args) } };
}

async function runReadTool(shopId: string, name: FastPathToolName, args: Json = {}): Promise<ToolOut | null> {
  if (!(FAST_PATH_TOOL_NAMES as readonly string[]).includes(name)) return null;
  const call = toolCall(name, args);
  switch (name) {
    case "daily_sales":
      return dailySalesTool(shopId);
    case "list_stock_alerts":
      return listStockAlertsTool(shopId);
    case "list_skus": {
      const total = (await listProducts(shopId)).filter((row) => row.active !== false).length;
      return { ok: true, content: JSON.stringify({ count: total }), summary: `Listed ${total} active SKUs` };
    }
    case "compare_sales_days":
      return tryRunSalesTool(shopId, call);
    case "best_margin_items":
    case "clearance_suggestions":
      return tryRunPricingTool(shopId, call);
    case "vendor_dues":
    case "payables_vs_receivables":
      return tryRunVendorPayablesTool(shopId, call);
    case "estimate_reorder_cost":
      return tryRunActionTool(shopId, call);
    case "get_daily_brief":
      return tryRunBriefTool(shopId, call);
    default:
      return tryRunReportTool(shopId, call);
  }
}

function parse(out: ToolOut | null): Json | null {
  if (!out || !out.ok) return null;
  try {
    const value: unknown = JSON.parse(out.content);
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : null;
  } catch {
    return null;
  }
}

const obj = (value: unknown): Json | null => (value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : null);
const arr = (value: unknown): Json[] => (Array.isArray(value) ? value.map((row) => obj(row)).filter((row): row is Json => row !== null) : []);
const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
const str = (value: unknown): string | null => (typeof value === "string" && value.length > 0 ? value : null);
const money = (paise: unknown): string | null => {
  const n = num(paise);
  return n === null ? null : formatPaiseDisplay(n);
};

// ---------------------------------------------------------------------------
// Per intent: call the tool and render. Return null for any missing field so the model answers instead.

type Built = { tool: FastPathToolName; out: ToolOut; message: string };

async function build(
  shopId: string,
  route: OwnerAiRoute,
  dict: Dict,
): Promise<Built | null> {
  const period = route.period;
  const p = period ? periodLabel(dict, period) : "";
  const finish = (tool: FastPathToolName, out: ToolOut | null, message: string | null): Built | null =>
    out && message ? { tool, out, message } : null;

  switch (route.intent) {
    case "sales": {
      if (!period) return null;
      if (period === "today") {
        const out = await runReadTool(shopId, "daily_sales");
        const daily = obj(parse(out)?.daily);
        const value = str(daily?.sales_value_display);
        const orderValue = str(daily?.order_value_display);
        const orders = num(daily?.order_count);
        const units = num(daily?.units_sold);
        if (!daily || value === null || orderValue === null || orders === null || units === null) return null;
        return finish("daily_sales", out, fill(dict.sales, { p, value, orders, units, orderValue }));
      }
      const out = await runReadTool(shopId, "sales_period", { period });
      const json = parse(out);
      const value = str(json?.sales_value_display);
      const orderValue = str(json?.order_value_display);
      const orders = num(json?.order_count);
      const units = num(json?.units_total);
      if (!json || value === null || orderValue === null || orders === null || units === null) return null;
      return finish("sales_period", out, fill(dict.sales, { p, value, orders, units, orderValue }));
    }
    case "compare_sales": {
      const out = await runReadTool(shopId, "compare_sales_days", { day_a: "today", day_b: "yesterday" });
      const compare = obj(parse(out)?.compare);
      const ua = num(obj(compare?.day_a)?.units);
      const ub = num(obj(compare?.day_b)?.units);
      const delta = num(compare?.delta_units);
      if (!compare || ua === null || ub === null || delta === null) return null;
      const vars = { a: dict.today, b: dict.yesterday, ua, ub, n: Math.abs(delta), u: ua };
      const template = delta > 0 ? dict.compareMore : delta < 0 ? dict.compareLess : dict.compareSame;
      return finish("compare_sales_days", out, fill(template, vars));
    }
    case "profit": {
      if (!period) return null;
      const out = await runReadTool(shopId, "margin_report", { period });
      const json = parse(out);
      const profit = str(json?.profit_display);
      const revenue = str(json?.revenue_display);
      const cost = str(json?.cost_display);
      const actual = str(json?.actual_profit_display);
      const expenses = str(json?.expenses_display);
      const margin = num(json?.margin_percent);
      const revenuePaise = num(json?.revenue_paise);
      if (!json || profit === null || actual === null || expenses === null || revenue === null || cost === null || margin === null || revenuePaise === null) return null;
      if (revenuePaise === 0) return finish("margin_report", out, fill(dict.noData, { p }));
      let message = fill(dict.profit, { p, profit, actual, expenses, margin, revenue, cost });
      if (arr(json.placeholder_cost_skus).length > 0) message += ` ${dict.estimateNote}`;
      return finish("margin_report", out, message);
    }
    case "best_margin": {
      if (!period) return null;
      const out = await runReadTool(shopId, "best_margin_items", { period, limit: 3 });
      const json = parse(out);
      if (!json) return null;
      const byPct = arr(json.by_margin_percent)[0];
      const byProfit = arr(json.by_profit)[0];
      if (!byPct || !byProfit) return finish("best_margin_items", out, fill(dict.noData, { p }));
      const name = str(byPct.name);
      const pct = num(byPct.margin_percent);
      const name2 = str(byProfit.name);
      const profit = money(byProfit.profit_paise);
      if (name === null || pct === null || name2 === null || profit === null) return null;
      return finish("best_margin_items", out, fill(dict.bestMargin, { p, name, pct, name2, profit }));
    }
    case "low_stock": {
      const out = await runReadTool(shopId, "list_stock_alerts");
      const json = parse(out);
      const n = num(json?.stock_alert_count);
      if (!json || n === null) return null;
      if (n === 0) return finish("list_stock_alerts", out, dict.lowStockNone);
      const names = arr(json.reorder_priorities).map((row) => str(row.name)).filter((v): v is string => v !== null).slice(0, 3);
      if (names.length === 0) return null;
      return finish("list_stock_alerts", out, fill(dict.lowStock, { n, names: names.join(", ") }));
    }
    case "udhaar": {
      const out = await runReadTool(shopId, "udhaar_balances");
      const json = parse(out);
      const n = num(json?.customer_count);
      const total = str(json?.total_outstanding_display);
      if (!json || n === null || total === null) return null;
      if (n === 0) return finish("udhaar_balances", out, dict.udhaarNone);
      const top = arr(json.customers)[0];
      const name = str(top?.name);
      const amt = str(top?.balance_display);
      if (name === null || amt === null) return null;
      return finish("udhaar_balances", out, fill(dict.udhaar, { n, total, name, amt }));
    }
    case "vendor_dues": {
      const out = await runReadTool(shopId, "vendor_dues");
      const json = parse(out);
      const n = num(json?.vendor_count);
      const total = str(json?.total_payable_display);
      const overdue = money(json?.total_overdue_paise);
      if (!json || n === null || total === null || overdue === null) return null;
      if (n === 0) return finish("vendor_dues", out, dict.vendorDuesNone);
      const top = arr(json.vendors)[0];
      const name = str(top?.name);
      const amt = str(top?.balance_display);
      if (name === null || amt === null) return null;
      return finish("vendor_dues", out, fill(dict.vendorDues, { n, total, overdue, name, amt }));
    }
    case "lena_dena": {
      const out = await runReadTool(shopId, "payables_vs_receivables");
      const json = parse(out);
      const pay = money(json?.payables_paise);
      const od = money(json?.payables_overdue_paise);
      const rec = money(json?.receivables_paise);
      const netPaise = num(json?.net_receivable_paise);
      if (!json || pay === null || od === null || rec === null || netPaise === null) return null;
      const net =
        netPaise > 0
          ? fill(dict.netPos, { x: formatPaiseDisplay(netPaise) })
          : netPaise < 0
            ? fill(dict.netNeg, { x: formatPaiseDisplay(-netPaise) })
            : dict.netZero;
      return finish("payables_vs_receivables", out, fill(dict.lenaDena, { pay, od, rec, net }));
    }
    case "top_customers": {
      if (!period) return null;
      const out = await runReadTool(shopId, "top_customers", { period, limit: 1 });
      const json = parse(out);
      if (!json) return null;
      const top = arr(json.customers)[0];
      if (!top) return finish("top_customers", out, fill(dict.noData, { p }));
      const name = str(top.name);
      const n = num(top.order_count);
      const value = str(top.value_display);
      if (name === null || n === null || value === null) return null;
      return finish("top_customers", out, fill(dict.topCustomer, { p, name, n, value }));
    }
    case "busiest_hour": {
      if (!period) return null;
      const out = await runReadTool(shopId, "sales_by_hour", { period });
      const json = parse(out);
      if (!json) return null;
      const busiest = obj(json.busiest_hour);
      if (!busiest) return finish("sales_by_hour", out, fill(dict.noData, { p }));
      const range = str(busiest.range);
      const n = num(busiest.order_count);
      const row = arr(json.hours).find((h) => h.hour === busiest.hour);
      const value = str(row?.value_display);
      if (range === null || n === null || value === null) return null;
      return finish("sales_by_hour", out, fill(dict.busiestHour, { p, range, n, value }));
    }
    case "slow_movers": {
      const out = await runReadTool(shopId, "slow_movers", { days: 30, limit: 1 });
      const json = parse(out);
      const n = num(json?.no_sales_count);
      const days = num(obj(json?.window)?.days);
      if (!json || n === null || days === null) return null;
      return finish("slow_movers", out, fill(n === 0 ? dict.slowMoversNone : dict.slowMovers, { n, days }));
    }
    case "clearance": {
      const out = await runReadTool(shopId, "clearance_suggestions", { days: 30, limit: 10 });
      const json = parse(out);
      const n = num(json?.no_sales_count);
      const days = num(json?.window_days);
      const shown = num(json?.shown_count);
      const value = money(json?.total_value_tied_up_paise);
      if (!json || n === null || days === null || shown === null || value === null) return null;
      if (n === 0) return finish("clearance_suggestions", out, fill(dict.clearanceNone, { days }));
      return finish("clearance_suggestions", out, fill(dict.clearance, { n, days, shown, value }));
    }
    case "daily_brief": {
      const out = await runReadTool(shopId, "get_daily_brief");
      const json = parse(out);
      const day = str(json?.brief_day);
      const orders = num(json?.orders);
      const sales = money(json?.sales_paise);
      const udhaar = money(json?.udhaar_paise);
      const payables = money(json?.payables_paise);
      if (!json || day === null || orders === null || sales === null || udhaar === null || payables === null) return null;
      return finish("get_daily_brief", out, fill(dict.brief, { day, orders, sales, udhaar, payables }));
    }
    case "sku_count": {
      const out = await runReadTool(shopId, "list_skus");
      const n = num(parse(out)?.count);
      if (n === null) return null;
      return finish("list_skus", out, fill(dict.skuCount, { n }));
    }
    case "orders_waiting": {
      if (!period) return null;
      const out = await runReadTool(shopId, "list_orders", { period, status: "waiting for payment", limit: 1 });
      const json = parse(out);
      const n = num(json?.matching_count);
      const total = num(json?.total_orders);
      if (!json || n === null || total === null) return null;
      return finish("list_orders", out, fill(dict.ordersWaiting, { p, n, total }));
    }
    case "reorder_cost": {
      const out = await runReadTool(shopId, "estimate_reorder_cost", { scope: "open drafts" });
      const json = parse(out);
      const total = str(json?.total_display);
      if (!json || total === null || !Array.isArray(json.lines) || !Array.isArray(json.vendors)) return null;
      if (json.lines.length === 0) return finish("estimate_reorder_cost", out, dict.reorderCostNone);
      return finish("estimate_reorder_cost", out, fill(dict.reorderCost, { total, n: json.lines.length, vendors: json.vendors.length }));
    }
    default:
      return null;
  }
}

/**
 * Answer a tier-1 route. Returns null when the route is not tier 1, the tool fails, or its result is not the
 * expected shape. The caller then sends the question to the model unchanged.
 */
export async function runFastPath(
  shopId: string,
  route: OwnerAiRoute,
  language: OwnerReplyLanguage,
): Promise<FastPathResult | null> {
  if (route.tier !== 1 || route.intent === "none") return null;
  // Second guard: never answer a pair the router's exactSupport table does not list, even if a caller builds the route by hand.
  if (!exactSupport(route.intent, route.period, route.period_defaulted).exact) return null;
  try {
    const built = await build(shopId, route, TEMPLATES[language] ?? TEMPLATES.en);
    if (!built) return null;
    const bareSales = route.intent === ("sales" satisfies OwnerAiIntent) && route.period_defaulted;
    return {
      message: built.message,
      tool: built.tool,
      summary: built.out.summary,
      suggestions: bareSales ? fastPathChips(language) : [],
    };
  } catch {
    return null;
  }
}
