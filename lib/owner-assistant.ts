/**
 * Owner desk AI assistant for catalogue + ops via SIE tool calling.
 * Vision, sales Q&A, and multilingual replies live in additive modules so
 * parallel PRs can extend tools without rewriting those paths.
 */
import { languageCommandReply, parseLanguageCommand } from "./chat-language-command";
import { loadOwnerLanguageState, saveOwnerLanguage } from "./chat-language-store";
import { parseChatLanguagePreference } from "./chat-language-preference";
import { chatFallbacks, models } from "./config/models";
import { shouldTryNextModel } from "./agent/chat-fallback";
import { ownerFallbackStatus, ownerThinkingStatus, ownerToolStatus, type OwnerStatusEvent } from "./owner-progress";
import { getPool } from "./db";
import { ocrImageText } from "./agent/read";
import { looksLikeProductLabel, looksLikeWrittenList, matchStockLines, parseStockList } from "./owner-stock-list";
import { HttpError } from "./http-error";
import {
  askMissingDraftFields,
  honestNoWriteMessage,
  unpreparedConfirmMessage,
  replyLanguageMismatch,
  languageRewriteNudge,
  ownerCancelledMessage,
  ownerConfirmHint,
  ownerGenericHelpMessage,
  ownerLanguageSystemAddon,
  ownerNoPendingMessage,
  ownerProductNotFoundMessage,
  ownerStockListText,
  parseDraftMarker,
  photoPromptFallback,
  replyLimitMessage,
  stripUnsupportedScripts,
  resolveOwnerReplyLanguage,
  type OwnerReplyLanguage,
} from "./owner-assistant-language";
import {
  activityLineForTool,
  isAmbiguousToolContent,
  dailySalesTool,
  draftVendorEmailTool,
  emptySessionMemory,
  executeConfirmedAction,
  listRecentOrdersTool,
  listStockAlertsTool,
  looksLikeCancellation,
  looksLikeConfirmation,
  looksLikeRestockIt,
  mergePendingActions,
  mergeSessionMemory,
  normalizeSessionMemory,
  parseMakeItOnHand,
  parsePendingAction,
  proposeAdjustStock,
  proposeUndoLastChange,
  proposeBulkPriceChange,
  proposePriceUpdate,
  proposeCreatePurchaseOrder,
  proposeRestockMatchingPlan,
  proposeRestockSku,
  sessionPromptBlock,
  type OpsRecovery,
  type OwnerReplyCard,
  type OwnerSessionMemory,
  type PendingOwnerAction,
} from "./owner-assistant-ops";
import {
  OWNER_SALES_TOOLS,
  SALES_SYSTEM_ADDON,
  tryRunSalesTool,
} from "./owner-assistant-sales";
import { BRIEF_SYSTEM_ADDON, OWNER_BRIEF_TOOLS, tryRunBriefTool } from "./owner-assistant-brief";
import { OWNER_PRICING_TOOLS, PRICING_SYSTEM_ADDON, tryRunPricingTool } from "./owner-assistant-pricing";
import { EXPORT_SYSTEM_ADDON, OWNER_EXPORT_TOOLS, tryRunExportTool } from "./owner-assistant-exports";
import { EXPENSE_SYSTEM_ADDON, OWNER_EXPENSE_TOOLS, tryRunExpenseTool } from "./owner-assistant-expenses";
import { COUNTER_ORDER_SYSTEM_ADDON, OWNER_COUNTER_ORDER_TOOLS, tryRunCounterOrderTool } from "./owner-assistant-counter-order";
import { COUNTER_PURCHASE_SYSTEM_ADDON, OWNER_COUNTER_PURCHASE_TOOLS, tryRunCounterPurchaseTool } from "./owner-assistant-counter-purchase";
import { OWNER_VENDOR_PAYABLES_TOOLS, VENDOR_PAYABLES_SYSTEM_ADDON, tryRunVendorPayablesTool } from "./owner-assistant-vendor-payables";
import { ACTION_SYSTEM_ADDON, OWNER_ACTION_TOOLS, tryRunActionTool } from "./owner-assistant-actions";
import { ORDER_SYSTEM_ADDON, OWNER_ORDER_TOOLS, tryRunOrderTool } from "./owner-assistant-orders";
import { correctPeriodCall, withRange, type PeriodCorrection } from "./owner-period-check";
import { calendarPromptBlock, shopCalendar } from "./shop-calendar";
import { bodyHasSentence, checkReplyNumbers, type VerifiedToolResult } from "./owner-money-check";
import { OWNER_REPORT_TOOLS, REPORT_SYSTEM_ADDON, tryRunReportTool } from "./owner-assistant-reports";
import { searchProducts } from "./agent/search";
import { activeSkuCodesNamedIn, applyTypedSkuCode } from "./owner-product-ref";
import { listVendors } from "./owner-ops";
import {
  proposeBulkAliases,
  proposeBulkImport,
  proposeBulkRetire,
  proposeBulkSubstituteGroups,
  costInsteadOfPrice,
  costPaiseFromArgs,
  proposeCreateSku,
  proposeLinkVendor,
  proposeUpdateSku,
} from "./owner-assistant-catalogue";
import { runFastPath } from "./owner-ai-fast-path";
import { recordRouting, type RoutingTier } from "./owner-ai-metrics";
import { hasWriteVerb, routeOwnerQuestion } from "./owner-ai-router";
import {
  draftToProductInput,
  extractDraftSkuFromImage,
  formatDraftSummary,
  mergeDraftFromOwnerText,
  missingDraftFields,
  type DraftSku,
} from "./owner-vision-sku";
import {
  bulkCreateProducts,
  bulkSetSubstituteGroups,
  createProduct,
  getProductBySku,
  listProducts,
  missingCreateFields,
  updateProduct,
  type BulkImportItem,
  type ProductInput,
} from "./products";
import {
  chat,
  type ChatMessage,
  type ChatToolCall,
  type ChatToolDefinition,
  SieAuthError,
  SieConfigError,
} from "./sie";

export type { OpsRecovery, OwnerReplyCard, OwnerSessionMemory, PendingOwnerAction };

const MAX_TOOL_ROUNDS = 6;

const skuItemProperties = {
  sku: { type: "string" },
  name: { type: "string" },
  aliases: { type: "array", items: { type: "string" } },
  unit: { type: "string" },
  price_rupees: { type: "number" },
  price_paise: { type: "number" },
  on_hand: { type: "number" },
  safety_days: { type: "number" },
  supplier_id: { type: "string" },
  substitute_group: {
    type: "string",
    description: "Staple family for OOS alternatives, e.g. rice, milk, soap, atta, oil, biscuit, noodles, dal, brush",
  },
} as const;

export const OWNER_SKU_TOOLS: ChatToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "list_skus",
      description:
        "Count and browse active catalogue SKUs (sku, name, price, on hand, vendor), sorted by SKU code, one page at a time. Use it for counts and browsing, not for finding a product by name: call search_products for that. Retired SKUs are not included.",
      parameters: {
        type: "object",
        properties: {
          limit: { type: "integer", description: "Rows per page, 1-100 (default 50)" },
          offset: { type: "integer", description: "Rows to skip, for the next page (default 0)" },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_products",
      description:
        "Find catalogue SKUs from what the owner said: a product name, brand, nickname, messy spelling or native-script word in any supported language (for example atta, fortune atta, ಮ್ಯಾಗಿ, आटा). Returns the matching sku codes with price and stock. Call it before get_sku, update_sku, adjust_stock, restock_sku or link_vendor_sku whenever the owner did not give an exact SKU code.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "The product words the owner used, as they said them" },
          limit: { type: "integer", description: "Max results, 1-10 (default 5)" },
          include_inactive: { type: "boolean", description: "Also search retired SKUs (default false)" },
        },
        required: ["query"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_sku",
      description: "Fetch one SKU by code.",
      parameters: {
        type: "object",
        properties: {
          sku: { type: "string", description: "SKU code, for example MAGGI-12" },
        },
        required: ["sku"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_vendors",
      description: "List vendors so a new SKU can be assigned to a supplier_id.",
      parameters: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "create_sku",
      description:
        "Create a catalogue SKU. Required: sku, name, and price_rupees (or price_paise). Optional: aliases, unit, on_hand, safety_days, supplier_id. Ask the owner for any missing required field before calling.",
      parameters: {
        type: "object",
        properties: { ...skuItemProperties },
        required: ["sku", "name"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "update_sku",
      description:
        "Propose an update to an existing SKU; the owner must Confirm before anything is saved. Pass sku to find it, then any fields to change (name, aliases, price_rupees, on_hand, supplier_id, active, unit, safety_days, substitute_group, or a new sku code).",
      parameters: {
        type: "object",
        properties: {
          sku: { type: "string", description: "Existing SKU code" },
          name: { type: "string" },
          aliases: {
            type: "array",
            items: { type: "string" },
            description: "REPLACES the whole alias list. Use only when the owner wants the list replaced. To add one name use add_aliases.",
          },
          add_aliases: { type: "array", items: { type: "string" }, description: "Names to ADD to the existing aliases. Preferred for 'add alias X'." },
          remove_aliases: { type: "array", items: { type: "string" }, description: "Names to remove from the existing aliases." },
          unit: { type: "string" },
          price_rupees: { type: "number" },
          price_paise: { type: "number" },
          cost_rupees: { type: "number", description: "Vendor cost per unit in rupees (what the shop pays). Use for 'cost 24'. Never use price_rupees for a cost." },
          on_hand: { type: "number" },
          safety_days: { type: "number" },
          supplier_id: { type: "string" },
          active: { type: "boolean" },
          substitute_group: {
            type: "string",
            description: "Staple family for OOS alternatives; empty string clears",
          },
          new_sku: { type: "string", description: "Optional replacement SKU code" },
        },
        required: ["sku"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "bulk_retire_skus",
      description:
        "Hide many SKUs at once by setting active=false (Owner QA junk, duplicates). Pass an array of sku codes. Inactive SKUs leave Counter matching and shop lists but stay visible in Owner Stock.",
      parameters: {
        type: "object",
        properties: {
          skus: {
            type: "array",
            items: { type: "string" },
            description: "SKU codes to retire, for example QA-TEST-PIN-001",
          },
        },
        required: ["skus"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "bulk_update_aliases",
      description:
        "Change aliases on several staple SKUs in one call. Each item needs sku plus add_aliases (adds to the list) or aliases (REPLACES the whole list, only when the owner asked to replace). Nothing is saved until the owner confirms.",
      parameters: {
        type: "object",
        properties: {
          updates: {
            type: "array",
            items: {
              type: "object",
              properties: {
                sku: { type: "string" },
                aliases: { type: "array", items: { type: "string" }, description: "Replaces the whole alias list" },
                add_aliases: { type: "array", items: { type: "string" } },
                remove_aliases: { type: "array", items: { type: "string" } },
              },
              required: ["sku"],
              additionalProperties: false,
            },
          },
        },
        required: ["updates"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "bulk_set_substitute_groups",
      description:
        "Assign staple substitute_group values so Counter can suggest in-stock brand alternatives when a SKU is OOS. Pass sku plus substitute_group (rice, milk, soap, atta, oil, biscuit, noodles, dal, brush, toothpaste) or empty string to clear.",
      parameters: {
        type: "object",
        properties: {
          updates: {
            type: "array",
            items: {
              type: "object",
              properties: {
                sku: { type: "string" },
                substitute_group: { type: "string" },
              },
              required: ["sku", "substitute_group"],
              additionalProperties: false,
            },
          },
        },
        required: ["updates"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "bulk_import_skus",
      description:
        "Create many catalogue SKUs in one call. Each item needs sku, name, and price_rupees (or price_paise). Use when the owner pastes a list or spreadsheet-like rows. Skip incomplete rows and report them.",
      parameters: {
        type: "object",
        properties: {
          items: {
            type: "array",
            items: {
              type: "object",
              properties: { ...skuItemProperties },
              required: ["sku", "name"],
              additionalProperties: false,
            },
          },
        },
        required: ["items"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "link_vendor_sku",
      description:
        "Assign an existing SKU to a vendor. Prefer supplier_id from list_vendors; vendor_name is accepted when the owner names the supplier in chat.",
      parameters: {
        type: "object",
        properties: {
          sku: { type: "string", description: "Existing SKU code" },
          supplier_id: { type: "string", description: "Vendor uuid from list_vendors" },
          vendor_name: { type: "string", description: "Vendor display name if id is unknown" },
          cost_rupees: { type: "number", description: "Vendor cost per unit in rupees when the owner gives one (\"cost 24\"). This is what the shop pays the vendor; it never changes the selling price." },
        },
        required: ["sku"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "undo_last_change",
      description:
        "Preview undoing the most recent catalogue write or stock change (confirm-then-act: the owner sees the product, field and values, and nothing changes until Confirm). Prefer this when the owner says undo, revert, or take that back. If the owner asks to revert a price change, pass change_type price so only a price change is considered. Changes older than 24 hours are refused.",
      parameters: {
        type: "object",
        properties: {
          change_type: { type: "string", enum: ["any", "price"], description: "price when the owner asked to undo or revert a price change; otherwise any" },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "adjust_stock",
      description:
        "Propose a stock on-hand change for a SKU (confirm-then-act). Pass sku (or rely on session last SKU), plus delta or absolute on_hand. Does not mutate until the owner confirms in UI or chat.",
      parameters: {
        type: "object",
        properties: {
          sku: { type: "string", description: "SKU code; optional when session last_sku is set" },
          delta: { type: "number", description: "Signed change, e.g. +12 or -3" },
          on_hand: { type: "number", description: "Absolute on-hand target" },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "restock_sku",
      description:
        "Reorder a low SKU from its vendor (confirm-then-act). This confirms a reorder draft or purchase order; it does NOT change on-hand stock. If the owner gave a quantity, pass it as qty and it is used exactly. Without qty the suggested quantity is used and the confirm text says so. For goods that already arrived or a stock correction use adjust_stock instead.",
      parameters: {
        type: "object",
        properties: {
          sku: { type: "string", description: "SKU code; optional when session last_sku is set" },
          qty: { type: "number", description: "Quantity the owner asked for. Always pass it when they said a number." },
          to_level: {
            type: "number",
            description: "Target stock level when the owner said 'restock to 20' or 'bring it up to 20'. The tool orders the gap between this level and the stock on hand. Do not also pass qty.",
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "create_purchase_order",
      description:
        "Place a purchase order (PO) with the product's vendor for an exact quantity (confirm-then-act). Use it for purchase order, PO, order from vendor, vendor ko order, mangwa do, order karo. It never changes on-hand stock: stock goes up only when the delivery is marked received. Always pass the quantity the owner said (20 packs = qty 20).",
      parameters: {
        type: "object",
        properties: {
          sku: { type: "string", description: "SKU code from search_products; optional when session last_sku is set" },
          qty: { type: "number", description: "Quantity the owner asked for, exactly as said. Omit only if they gave none." },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_stock_alerts",
      description:
        "List live stock alerts (sku, on_hand, days cover, suggested_qty, reason). Use this for what's low / reorder answers — never invent cover from memory.",
      parameters: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "daily_sales",
      description: "Shop-today sales snapshot (units, held/UPI order count and value) plus the 7-day sales window.",
      parameters: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_recent_orders",
      description: "List the newest customer orders (status, customer, total, short raw text).",
      parameters: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "draft_vendor_email",
      description:
        "Draft a vendor purchase-order email for a SKU. Default is preview only. Set send=true only when the owner asked to send — that still needs confirm-then-act before mail goes out.",
      parameters: {
        type: "object",
        properties: {
          sku: { type: "string" },
          qty: { type: "number" },
          supplier_id: { type: "string" },
          vendor_name: { type: "string" },
          reorder_id: { type: "string", description: "Optional existing reorder draft uuid" },
          send: {
            type: "boolean",
            description: "If true, propose sending the draft (still needs owner confirm)",
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "restock_matching",
      description:
        "Propose restocking every low-stock alert matching a query (e.g. Maggi). Optional include_vendor_email drafts a PO; send_email=true adds a send step. All steps become ONE confirm-then-act plan.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Match sku/name/alias/group, e.g. Maggi" },
          include_vendor_email: {
            type: "boolean",
            description: "If true, also draft a vendor email for the first matched SKU",
          },
          send_email: {
            type: "boolean",
            description: "If true, include a confirm-then-act send step for the vendor email",
          },
        },
        required: ["query"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "bulk_price_change",
      description:
        "Propose raising or cutting prices for every active SKU matching a query (confirm-then-act). Example: query=oil, percent=5 for raise all oils +5%.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Match sku/name/alias/substitute_group" },
          percent: { type: "number", description: "Signed percent, e.g. 5 or -5" },
          amount_rupees: {
            type: "number",
            description: "Signed flat rupee change per SKU when percent is not used",
          },
        },
        required: ["query"],
        additionalProperties: false,
      },
    },
  },
];

const SYSTEM_PROMPT = `You are BaatKhata's owner desk assistant for the kirana catalogue and day-to-day ops.
You help the owner add or update SKUs, bulk-import lists, link SKUs to vendors, clean up QA junk, refresh staple brand aliases, set substitute groups for OOS alternatives, undo the last catalogue change, check stock alerts and daily sales, restock or adjust stock, list recent orders, draft vendor emails, multi-step restock+email plans, and bulk price changes.
Prefer calling tools instead of inventing catalogue rows or stock numbers.
Never count rows yourself. For "how many SKUs", call list_skus and quote its count field or summary_sentence exactly.
When the owner names a product without an exact SKU code (any of the 11 languages, Latin or native script, messy spelling), call search_products first, then use the returned sku in get_sku, update_sku, adjust_stock, restock_sku, link_vendor_sku and the like. If results has ambiguous=true or several results are close, list the top 2 or 3 (name, price, stock) and ask which one before any write action; never pick silently for writes. For read-only questions ("atta ka stock kitna hai?") with several results, answer for all of them from the tool result. If nothing matches, say so and ask for the name or SKU code. Never type a SKU code that was not returned by a tool. list_skus is for counts and browsing, not for finding a product; it returns one page, so use its has_more and offset to page.
When details are missing (especially sku, name, or price), ask one clear question. Do not invent prices.
Pack photos are pre-read into a draft SKU (name, pack, MRP, barcode). Ask only for fields still missing from that draft. Map barcode→sku (or a short slug from name), pack into name/unit, MRP→price_rupees, then call create_sku.
When the owner sends a photo together with the missing fields, call create_sku (or update_sku) in that same turn.
For many SKUs at once, call bulk_import_skus once with every complete row.
To move a SKU to a vendor, call list_vendors if needed, then link_vendor_sku.
For catalogue cleanup, prefer bulk_retire_skus for QA/duplicate junk and bulk_update_aliases for staple nicknames (milk, atta, rice, oil, biscuits, soap, Maggi, sugar, tea) including Hinglish/Kannada speech and real brand names customers say.
When adding brand depth, put real brand aliases on primary SKUs and add alternate brand SKUs with brand-specific aliases only (avoid bare rice/brush/biscuit on alts). Then call bulk_set_substitute_groups so OOS holds can suggest in-stock brands.
When the owner asks to undo or revert, call undo_last_change.
For "what's low", "reorder", or cover questions, call list_stock_alerts and answer from live on_hand / suggested_qty / reason. It already checks open drafts and purchase orders: only list SKUs marked needs_draft as still to reorder, mention draft_pending (waiting for the owner) and po_open (already ordered) separately, and give confidence as a percent with its one-line reason. The panel shows one-tap buttons, so do not ask the owner to type a confirmation for those.
For today's sales, call daily_sales. For recent bills, call list_recent_orders and say each bill's status_label as given. confirming_done means the customer is at "Anything else?" and is NOT waiting for payment; only waiting_for_payment=true bills (awaiting_payment_choice, upi_draft) are waiting on payment.
Purchase order, PO, "order from vendor", "vendor ko order", "mangwa do" -> create_purchase_order with the exact qty the owner said; it never changes on-hand stock until the delivery is received. Direct stock changes ("restock 20", "add 20 to stock", "20 aaya", goods already arrived) use adjust_stock with delta. Always pass the owner's own number (the latest wins); suggested quantities are only for when they gave none. Reorder a low SKU at the suggested quantity with restock_sku. "Restock to 20" or "bring all low items up to 20" is a target level: pass to_level=20 (not qty=20) for each low SKU, so only the gap is ordered. Stock adjusts use adjust_stock. Restock all low matches (e.g. Maggi) with restock_matching; set include_vendor_email or send_email when they also want a vendor PO draft/send — that becomes ONE multi-step plan with a single Confirm.
Every catalogue write (create_sku, update_sku, bulk_*, link_vendor_sku) only proposes a change and waits for the owner's Confirm. A vendor cost ("cost 24", what the shop pays) goes in cost_rupees on link_vendor_sku or update_sku, never in price_rupees (the selling price). For "add alias X" pass add_aliases (or remove_aliases); pass aliases only when the owner clearly wants the whole list replaced, because it overwrites every existing alias.
Bulk price moves use bulk_price_change (query + percent or amount_rupees), e.g. raise all oils +5%. Single SKU price via update_sku still confirm-then-act.
Vendor PO emails: draft_vendor_email for preview; only pass send=true after they ask to send, and still wait for confirm.
When tools return needs_confirmation, summarize the full plan (all steps) in one short sentence and ask them to Confirm once in the UI or reply yes. Never claim stock/price/restock/vendor-send succeeded until a later confirmed tool result.
If several confirm tools fire in one turn, they merge into one plan — still one Confirm.
Use session memory for short follow-ups like "make it 50" (last SKU) without re-asking.
Keep replies short and practical. Plain text only — no markdown.
Confirm create/update/import/link/retire/alias/substitute/undo only after a successful matching tool result in this turn.
Never claim a SKU was created, updated, imported, linked, retired, or undone from earlier chat history alone.
${SALES_SYSTEM_ADDON}
${REPORT_SYSTEM_ADDON}
${ACTION_SYSTEM_ADDON}
${ORDER_SYSTEM_ADDON}
${VENDOR_PAYABLES_SYSTEM_ADDON}
${EXPENSE_SYSTEM_ADDON}
${COUNTER_PURCHASE_SYSTEM_ADDON}
${COUNTER_ORDER_SYSTEM_ADDON}
${PRICING_SYSTEM_ADDON}
${BRIEF_SYSTEM_ADDON}
${EXPORT_SYSTEM_ADDON}
Money and counts: quote the tool's rupee amounts and numbers exactly (when replying in English you may quote summary_sentence as is; in any other language restate its facts in the reply language, because summary_sentence is English and exists for facts, not wording). Never add, multiply or total numbers yourself (selling prices are not costs). If you need a total, call the tool that computes it (estimate_reorder_cost, margin_report, sales_period).
Triggers: profit, margin, kamaai, munafa, "kitna kamaya" -> margin_report; best customer, top customer -> top_customers; kis time, busiest hour, peak -> sales_by_hour; slow movers, dead stock, "nahi bike" -> slow_movers; lead time, vendor details -> get_vendor; "summary bhejo", send summary -> send_owner_summary; reorder cost, "kitna lagega" -> estimate_reorder_cost; udhaar, udhar, khata, credit, baaki, "dena hai", "paisa lena hai", saala, kadan, appu, kadam -> udhaar_balances (who owes) or customer_udhaar (one customer); "udhaar likho" -> add_udhaar; "ne paise diye" -> record_udhaar_payment; "reminder bhejo" -> send_udhaar_reminder; "vendor ko kitna dena hai", "kis vendor ka baaki", payable, supplier dues -> vendor_dues; one vendor's account -> vendor_account; "vendor ka bill likho" -> add_vendor_bill; "vendor ko paise diye" -> record_vendor_payment; kharcha, kharch, "chai pe 50 kharcha", "bijli bill diya", expense -> add_expense; "is mahine kitna kharcha hua", expenses this week -> expense_report; profit questions always give Counter profit and Actual profit (margin_report); payables vs udhaar -> payables_vs_receivables; "best margin", "zyada munafa", "kis mein margin zyada" -> best_margin_items; "kitne mein bechu", "rate kya rakhu", "price suggest", "price kya rakhna chahiye" -> suggest_price; clearance, "sale lagao", discount, "dead stock offer", "kya sasta karu" -> clearance_suggestions; daily brief, morning brief, \"aaj ka brief\", \"subah ka summary\" -> get_daily_brief (preview only).`;

/** Tools that actually mutate after a successful (non-pending) result. */
const WRITE_TOOLS = new Set([
  "create_sku",
  "update_sku",
  "bulk_import_skus",
  "bulk_retire_skus",
  "bulk_update_aliases",
  "bulk_set_substitute_groups",
  "link_vendor_sku",
  "undo_last_change",
  "confirm_pending_action",
]);

const TOOL_NUDGE =
  "Stop. You did not call a catalogue write tool. Call create_sku, update_sku, bulk_import_skus, bulk_retire_skus, bulk_update_aliases, bulk_set_substitute_groups, link_vendor_sku, or undo_last_change now with the fields I already gave you. Do not claim success until the tool returns.";

/** A write request: a number with stock/set/PO/order/restock wording, or retire/link wording (which needs no number). */
const CODE_WRITE_WITH_NUMBER = /\d[\s\S]*\b(stock|set|po|order|restock|kar do|karo|banao|packs?|pcs|units?)\b|\b(stock|set|po|order|restock|kar do|karo|banao)\b[\s\S]*\d/i;
const CODE_WRITE_NO_NUMBER = /\b(retire|deactivate|link)\b|\b(set|make)\b[\s\S]*\b(vendor|supplier)\b/i;

export function ownerTypedCodeNudge(codes: string[]): string {
  return `The owner typed the exact SKU code ${codes.join(" and ")}; use it. Do not ask which product they mean and do not list other products. Call the matching write tool now with sku ${codes.join(" and ")} and the details the owner gave.`;
}

const CONFIRM_NUDGE =
  "Stop. You asked the owner to confirm, but you did not call a tool, so no Confirm button exists. Call the write tool that matches the request now (for example adjust_stock, restock_sku, update_sku, bulk_price_change or approve_orders) with the details the owner gave (the latest number wins). If no tool matches the request, say plainly that you cannot do that yet and do not ask for confirmation. Do not ask for confirmation in text. The app shows the buttons after the tool returns needs_confirmation.";

/** Runs a propose step; a 404 from the product lookup becomes a localized "not found" result instead of a raw HttpError. */
async function friendlyNotFound<T extends { ok: boolean; content: string; summary: string }>(
  run: () => Promise<T>,
  language: OwnerReplyLanguage,
): Promise<T | { ok: false; content: string; summary: string; pending?: undefined; session_patch?: undefined }> {
  try {
    return await run();
  } catch (err) {
    if (!(err instanceof HttpError) || err.status !== 404) throw err;
    const message = ownerProductNotFoundMessage(language);
    return { ok: false, content: JSON.stringify({ error: err.message }), summary: message };
  }
}

/** A raw lookup error ("Product not found") the model copied into its reply instead of explaining it. */
const RAW_NOT_FOUND = /^\W*(product|sku) not found( in this shop)?\W*$/i;

const PICK_RE = /^\W*(?:option|number|no\.?|#)?\s*(\d{1,2})\s*[.)]?\W*$/i;

/**
 * "1" after a "which product?" list: the SKU the owner means. Reads the numbered line the owner saw in the last
 * assistant turn and matches its name against the catalogue; falls back to the SKU list kept in session memory.
 */
export async function resolveNumberedPick(
  shopId: string,
  history: OwnerChatTurn[],
  userText: string,
  session: OwnerSessionMemory,
): Promise<{ sku: string; name: string; index: number; request: string } | null> {
  const match = PICK_RE.exec(userText.trim());
  if (!match) return null;
  const index = Number(match[1]);
  const last = history.length > 0 ? history[history.length - 1]! : null;
  if (index < 1 || !last || last.role !== "assistant") return null;
  const listed = new Map<number, string>();
  for (const line of last.content.split(/\r?\n/)) {
    const row = /^\s*(\d{1,2})[.)]\s+(.+)$/.exec(line);
    if (!row) continue;
    const name = row[2]!.replace(/[*_`]/g, "").split(/\s+[(\u20b9\u2014\u2013-]\s*|\s*,\s+|\s+\u20b9/)[0]!.trim();
    if (name) listed.set(Number(row[1]), name);
  }
  if (listed.size === 0 && !session.pick_skus?.length) return null;
  const request = [...history].reverse().find((turn) => turn.role === "user" && !PICK_RE.test(turn.content.trim()))?.content.trim() ?? "";
  const shownName = listed.get(index);
  if (shownName) {
    const found = await searchProducts(shopId, shownName, { limit: 5 });
    const want = shownName.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    const hit =
      found.results.find((row) => row.name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim() === want) ??
      (found.results.length === 1 ? found.results[0] : undefined);
    if (hit) return { sku: hit.sku, name: hit.name, index, request };
  }
  const sku = listed.size === 0 ? session.pick_skus?.[index - 1] : undefined;
  if (!sku) return null;
  try {
    const product = await getProductBySku(shopId, sku);
    return { sku: String(product.sku), name: String(product.name), index, request };
  } catch {
    return null;
  }
}

/** True when a reply asks the owner to confirm a change (Latin or Indic script). */
const LOOKUP_TOOLS = new Set(["search_products", "get_sku", "list_skus"]);

/**
 * True when the owner asked a read-only question (no write verb) and a report or price tool already answered it.
 * Words like "priced" in that answer describe the data; they are not a claim that something was written.
 */
export function isAnsweredReadQuestion(userText: string, trace: OwnerAssistantResult["tool_trace"]): boolean {
  if (hasWriteVerb(userText)) return false;
  return hasReadAnswer(trace.filter((row) => !LOOKUP_TOOLS.has(row.name)));
}

export function hasReadAnswer(trace: OwnerAssistantResult["tool_trace"]): boolean {
  return trace.some(
    (row) =>
      row.ok &&
      !WRITE_TOOLS.has(row.name) &&
      !SKU_WRITE_TOOLS.has(row.name) &&
      !row.summary.startsWith("Awaiting confirm:"),
  );
}

/**
 * A direct ask to the owner to confirm or approve something ("Please Confirm.", "Confirm karein?", "Should I approve those?").
 * Data words such as "2 orders confirmed" never match, so this is safe to apply even when a read tool answered.
 */
export function asksOwnerToConfirm(text: string): boolean {
  return /\bplease confirm\b|\bconfirm\s*\?|\bconfirm (karein|karo|kijiye|kare|karna|to proceed|to apply|to send|to go ahead)\b|\b(shall|should) i (go ahead|proceed|approve|reject|send|apply|cancel|remind)\b|\b(go ahead|proceed)\s*\?|\b(reply|say|type|write) (yes|haan)\b|कन्फ़र्म करें|कन्फर्म करें|ಕನ್ಫರ್ಮ್ ಮಾಡಿ|ಹೌದು ಬರೆಯಿರಿ|हाँ लिखें/i.test(text);
}

export function asksForConfirmation(text: string): boolean {
  return /\bconfirm\b|कन्फ़र्म|कन्फर्म|पुष्टि|ಕನ್ಫರ್ಮ್|ಖಚಿತ|ದೃಢ|உறுதி|నిర్ధారి|സ്ഥിരീകരി|\b(reply|say|type|write) (yes|haan)\b|ಹೌದು ಬರೆಯಿರಿ|हाँ लिखें/i.test(text);
}

/** One pending plan (one Confirm) adding each stock-list delta to its SKU. Same SKU twice is summed first. */
async function proposeStockPlan(
  shopId: string,
  entries: Array<{ sku: string; delta: number }>,
  session: OwnerSessionMemory,
  language: OwnerReplyLanguage,
): Promise<{ pending: PendingOwnerAction | null; skipped: string[]; trace: OwnerAssistantResult["tool_trace"]; session: OwnerSessionMemory }> {
  const totals = new Map<string, number>();
  for (const entry of entries) totals.set(entry.sku, (totals.get(entry.sku) ?? 0) + entry.delta);
  let pending: PendingOwnerAction | null = null;
  const skipped: string[] = [];
  const trace: OwnerAssistantResult["tool_trace"] = [];
  let next = session;
  for (const [sku, delta] of totals) {
    const proposed = await friendlyNotFound(() => proposeAdjustStock(shopId, { sku, delta }, next), language);
    trace.push({ name: "adjust_stock", ok: proposed.ok, summary: proposed.summary });
    if (!proposed.ok || !proposed.pending) {
      skipped.push(proposed.summary);
      continue;
    }
    pending = mergePendingActions(pending, proposed.pending);
    next = mergeSessionMemory(next, proposed.session_patch);
  }
  return { pending, skipped, trace, session: next };
}

/** Photo of a written stock note: one Confirm for every line that matched. Null when the photo is not a stock list. */
async function stockListFromPhoto(
  shopId: string,
  imageDataUrl: string,
  session: OwnerSessionMemory,
  language: OwnerReplyLanguage,
): Promise<Omit<OwnerAssistantResult, "activity_lines" | "recovery"> | null> {
  const text = ownerStockListText(language);
  let parsed: ReturnType<typeof parseStockList>;
  let ocrText: string;
  try {
    ocrText = await ocrImageText(imageDataUrl);
    parsed = parseStockList(ocrText);
    if (!parsed.isStockList && !looksLikeProductLabel(ocrText)) {
      // A sideways handwritten note can read as partly plausible words, so the first read may be wrong. Try every turn.
      const again = await ocrImageText(imageDataUrl, { thorough: true });
      if (again) {
        const retry = parseStockList(again);
        if (retry.isStockList || ocrText.trim() === "") {
          ocrText = again;
          parsed = retry;
        }
      }
    }
  } catch (err) {
    // Without the OCR text a stock note cannot be told from a pack, so do not guess: ask for a resend.
    console.warn("Owner photo OCR failed:", err instanceof Error ? `${err.name}: ${err.message}`.slice(0, 200) : "unknown");
    return { message: text.ocrRetry, tool_trace: [], pending_action: null, session };
  }
  if (!parsed.isStockList) {
    // A written list that did not parse is not a product pack: ask instead of drafting a SKU from it.
    if (looksLikeWrittenList(ocrText)) return { message: text.askKind, tool_trace: [], pending_action: null, session };
    return null;
  }
  return stockPlanFromLines(shopId, parsed, session, language);
}

/** Matches parsed stock lines to the catalogue and builds the which-one question or the single Confirm plan. */
async function stockPlanFromLines(
  shopId: string,
  parsed: ReturnType<typeof parseStockList>,
  session: OwnerSessionMemory,
  language: OwnerReplyLanguage,
): Promise<Omit<OwnerAssistantResult, "activity_lines" | "recovery">> {
  const text = ownerStockListText(language);
  const unclear = parsed.skipped.length > 0 ? [text.unclear(parsed.skipped)] : [];
  const matches = await matchStockLines(shopId, parsed.lines);
  const resolved = matches.flatMap((m) => (m.kind === "resolved" ? [{ sku: m.sku, delta: m.line.qty }] : []));
  const notFound = matches.flatMap((m) => (m.kind === "not_found" ? [m.line.name] : []));
  const ambiguous = matches.flatMap((m) => (m.kind === "ambiguous" ? [m] : []));

  if (ambiguous.length > 0) {
    // Ask about the first unclear line; the resolved ones wait in session so one Confirm covers them all.
    const first = ambiguous[0]!;
    const options = first.options;
    const lines = [
      text.which(first.line.name, first.line.qty),
      ...options.map((row, i) => `${i + 1}) ${row.name} (${row.sku})`),
    ];
    const later = [...ambiguous.slice(1).map((m) => m.line.name), ...notFound];
    if (later.length > 0) lines.push(text.moreToAsk(later));
    lines.push(...unclear);
    return {
      message: lines.join("\n"),
      tool_trace: [],
      pending_action: null,
      session: mergeSessionMemory(session, {
        pick_skus: options.map((row) => row.sku),
        stock_pick: { delta: first.line.qty, rest: resolved },
      }),
    };
  }

  const plan = await proposeStockPlan(shopId, resolved, session, language);
  if (!plan.pending) {
    return { message: [text.noneFound, ...(notFound.length > 0 ? [text.notFound(notFound)] : []), ...unclear].join("\n"), tool_trace: plan.trace, pending_action: null, session: plan.session };
  }
  const extra = [...(notFound.length > 0 ? [text.notFound(notFound)] : []), ...unclear].map((line) => `\n${line}`).join("");
  return {
    message: `${ownerConfirmHint(language, plan.pending.summary)}${extra}`,
    tool_trace: plan.trace,
    pending_action: plan.pending,
    session: plan.session,
  };
}

export type OwnerChatTurn = {
  role: "user" | "assistant";
  content: string;
};

function recoverDraftFromHistory(history: OwnerChatTurn[]): DraftSku | null {
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const turn = history[i]!;
    if (turn.role !== "assistant") continue;
    const parsed = parseDraftMarker(turn.content);
    if (parsed) return parsed;
  }
  return null;
}

export type OwnerAssistantResult = {
  message: string;
  tool_trace: Array<{ name: string; ok: boolean; summary: string }>;
  pending_action: PendingOwnerAction | null;
  activity_lines: string[];
  session: OwnerSessionMemory;
  recovery: OpsRecovery | null;
  /** Structured cards (reorder priorities with one-tap actions). */
  cards?: OwnerReplyCard[];
  /** True when tier 1 answered from one owner tool with no model call. */
  instant?: boolean;
  /** SIE model id that wrote the reply. Absent for the instant tier-1 path. */
  model?: string;
  /** Set with instant: the tier that answered (1). */
  tier?: 1;
  /** Tap-to-send follow-ups the panel can show under the reply. text is what the chip sends. */
  suggestions?: Array<{ label: string; text: string }>;
};

export type OwnerAssistantOptions = {
  session?: OwnerSessionMemory | null;
  confirm_action?: PendingOwnerAction | null;
  cancel_pending?: boolean;
  /** Settings default (shops.owner_language). Detection still wins when clear. */
  preferred_language?: OwnerReplyLanguage | null;
  /** Progress events for the owner stream. Not called on the instant tier-1 path. */
  onStatus?: (event: OwnerStatusEvent) => void;
};

export function hasSuccessfulWrite(trace: OwnerAssistantResult["tool_trace"]): boolean {
  return trace.some(
    (row) => row.ok && WRITE_TOOLS.has(row.name) && !row.summary.startsWith("Awaiting confirm:"),
  );
}

export function claimsWriteSuccess(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (
    /created successfully|updated successfully|imported successfully|linked successfully|undone successfully|has been (created|updated|saved|added|imported|linked|undone|restocked|adjusted|sent)|successfully (created|updated|saved|added|imported|linked|undone|restocked|adjusted|sent)/i.test(
      trimmed,
    )
  ) {
    return true;
  }
  const lower = trimmed.toLowerCase();
  const action =
    /\b(created|updated|saved|added|imported|linked|undone|reverted|restocked|adjusted|priced)\b/.test(
      lower,
    );
  const target =
    /\b(sku|product|catalogue|catalog|vendor|bulk|stock|price)\b/.test(lower) ||
    /₹|rs\.?|rupees?|on hand|on_hand/.test(lower) ||
    /[A-Z0-9]+-[A-Z0-9-]+/.test(trimmed);
  return action && target;
}

/** True when every number in the plan summary also appears in the reply, so the owner can see the quantity. */
function bodyKeepsPlanNumbers(body: string, summary: string): boolean {
  const nums = summary.match(/(?<![\w.-])\d+(?![\w-])/g) ?? [];
  return nums.every((n) => new RegExp(`(?<![\\d.])${n.replace(".", "\\.")}(?![\\d])`).test(body));
}

/**
 * True when the reply states a number that is neither in the plan summary nor in what the owner said, for example
 * "Retire 223 SKUs" over a plan that lists 2. The summary is what Confirm will do, so it is the only source of numbers.
 */
export function bodyContradictsPlanNumbers(body: string, summary: string, ownerText: string): boolean {
  const numbers = (text: string) =>
    (text.replace(/^\s*\d{1,2}[.)]\s/gm, "").match(/(?<![\w.-])\d+(?:\.\d+)?(?![\w-])/g) ?? []).map((n) => Number(n));
  const known = new Set([...numbers(summary), ...numbers(ownerText)]);
  return numbers(body).some((n) => !known.has(n));
}

/** True when the plan sets a vendor cost but the reply talks about changing the price. */
function calledCostAPriceChange(body: string, summary: string): boolean {
  return /\bvendor cost\b/i.test(summary) && !/\bprice\b/i.test(summary.replace(/selling price unchanged/gi, "")) && /\bprice\b/i.test(body.replace(/selling price unchanged/gi, ""));
}

export function claimsMutatingOpsSuccess(text: string): boolean {
  return /\b(restocked|adjusted|priced|sent (the )?vendor|on hand (is now|set to)|price (is now|set to))\b/i.test(
    text,
  );
}

export function stripAssistantMarkdown(text: string): string {
  return text
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/(^|[^\w])\*([^*\n]+)\*(?!\w)/g, "$1$2")
    .replace(/`([^`]+)`/g, "$1")
    .trim();
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  return {};
}

function parseArgs(raw: string): Record<string, unknown> {
  try {
    return asRecord(JSON.parse(raw || "{}"));
  } catch {
    throw new HttpError(400, "Tool arguments were not valid JSON");
  }
}

/** Every tool the owner AI can call. The model, the guard test and the write list below all read this one array. */
export const OWNER_ALL_TOOLS: ChatToolDefinition[] = [
  ...OWNER_SKU_TOOLS,
  ...OWNER_SALES_TOOLS,
  ...OWNER_REPORT_TOOLS,
  ...OWNER_ACTION_TOOLS,
  ...OWNER_ORDER_TOOLS,
  ...OWNER_VENDOR_PAYABLES_TOOLS,
  ...OWNER_EXPENSE_TOOLS,
  ...OWNER_COUNTER_PURCHASE_TOOLS,
  ...OWNER_COUNTER_ORDER_TOOLS,
  ...OWNER_PRICING_TOOLS,
  ...OWNER_BRIEF_TOOLS,
  ...OWNER_EXPORT_TOOLS,
];

/**
 * Tools that change data or send something. Each must only return a pending action; the write
 * runs in executeConfirmedAction after the owner's Confirm. tests/owner-ai-confirm-all-writes.test.ts
 * fails when a tool in OWNER_ALL_TOOLS is in neither this list nor the test's read-only list.
 */
export const OWNER_WRITE_TOOL_NAMES: readonly string[] = [
  "create_sku",
  "update_sku",
  "bulk_retire_skus",
  "bulk_update_aliases",
  "bulk_set_substitute_groups",
  "bulk_import_skus",
  "link_vendor_sku",
  "undo_last_change",
  "adjust_stock",
  "restock_sku",
  "create_purchase_order",
  "restock_matching",
  "bulk_price_change",
  "draft_vendor_email",
  "send_owner_summary",
  "add_udhaar",
  "record_udhaar_payment",
  "send_udhaar_reminder",
  "add_vendor_bill",
  "record_vendor_payment",
  "add_expense",
  "record_counter_purchase",
  "create_counter_order",
  "approve_orders",
];

function productInputFromArgs(args: Record<string, unknown>): ProductInput {
  const aliases = Array.isArray(args.aliases)
    ? args.aliases.map((item) => String(item)).filter(Boolean)
    : undefined;
  const substituteGroup =
    typeof args.substitute_group === "string" ? args.substitute_group : undefined;
  return {
    sku: typeof args.sku === "string" ? args.sku : typeof args.new_sku === "string" ? args.new_sku : undefined,
    name: typeof args.name === "string" ? args.name : undefined,
    aliases,
    unit: typeof args.unit === "string" ? args.unit : undefined,
    price_paise: typeof args.price_paise === "number" ? args.price_paise : undefined,
    price_rupees: typeof args.price_rupees === "number" ? args.price_rupees : undefined,
    on_hand: typeof args.on_hand === "number" ? args.on_hand : undefined,
    safety_days: typeof args.safety_days === "number" ? args.safety_days : undefined,
    supplier_id: typeof args.supplier_id === "string" ? args.supplier_id : undefined,
    active: typeof args.active === "boolean" ? args.active : undefined,
    substitute_group: substituteGroup,
  };
}

function bulkItemsFromArgs(args: Record<string, unknown>): BulkImportItem[] {
  const raw = Array.isArray(args.items) ? args.items : [];
  return raw.map((item) => {
    const row = asRecord(item);
    return productInputFromArgs(row) as BulkImportItem;
  });
}

async function resolveVendorId(
  shopId: string,
  supplierId?: string,
  vendorName?: string,
): Promise<string> {
  if (supplierId?.trim()) return supplierId.trim();
  const name = vendorName?.trim();
  if (!name) throw new HttpError(400, "supplier_id or vendor_name is required");
  const vendors = await listVendors(shopId);
  const needle = name.toLowerCase();
  const matches = vendors.filter((row) => String(row.name).toLowerCase() === needle);
  if (matches.length === 1) return String(matches[0]!.id);
  const fuzzy = vendors.filter((row) => String(row.name).toLowerCase().includes(needle));
  if (fuzzy.length === 1) return String(fuzzy[0]!.id);
  if (fuzzy.length === 0 && matches.length === 0) {
    throw new HttpError(404, `No vendor named ${name}`);
  }
  throw new HttpError(409, `Multiple vendors match ${name}; pass supplier_id`);
}

type ToolRunResult = {
  ok: boolean;
  content: string;
  summary: string;
  /** list_skus only: exact active SKU count. */
  count?: number;
  pending?: PendingOwnerAction | null;
  activity_line?: string | null;
  session_patch?: Partial<OwnerSessionMemory>;
  cards?: OwnerReplyCard[];
  /** search_products only: the SKUs of an ambiguous result, or [] when the search was clear. */
  ambiguous_skus?: string[];
};

const SKU_WRITE_TOOLS = new Set(["update_sku", "adjust_stock", "restock_sku", "create_purchase_order", "link_vendor_sku"]);

/** The model must quote list_skus.count. If its reply states a different SKU total, the tool's number replaces it. */
export function correctSkuCount(body: string, count: number): string {
  return body.replace(/\b(\d+)(\s+(?:active\s+|total\s+)?SKUs?\b)/gi, (match, num: string, rest: string) =>
    Number(num) === count ? match : `${count}${rest}`,
  );
}

async function runTool(
  shopId: string,
  call: ChatToolCall,
  session: OwnerSessionMemory,
  ownerText = "",
): Promise<ToolRunResult> {
  try {
    const rawArgs = parseArgs(call.function.arguments);
    const args = rawArgs;
    switch (call.function.name) {
      case "list_skus": {
        const products = (await listProducts(shopId)).filter((row) => row.active !== false);
        const total = products.length;
        const limit = Math.min(100, Math.max(1, Math.floor(Number(args.limit)) || 50));
        const offset = Math.max(0, Math.floor(Number(args.offset)) || 0);
        const slim = products.slice(offset, offset + limit).map((row) => ({
          sku: row.sku,
          name: row.name,
          price_display: row.price_display,
          on_hand: row.on_hand,
          supplier_name: row.supplier_name,
          active: row.active,
          substitute_group: row.substitute_group ?? null,
        }));
        const hasMore = offset + slim.length < total;
        const countSentence = `You have ${total} active SKUs in your catalogue.`;
        const pageNote = `Showing ${slim.length} of ${total}; call search_products to find a specific product or list_skus with offset for the next page.`;
        return {
          ok: true,
          content: JSON.stringify({
            count: total,
            returned: slim.length,
            offset,
            has_more: hasMore,
            summary_sentence: hasMore ? `${countSentence} ${pageNote}` : countSentence,
            note: hasMore
              ? `count is the exact number of active SKUs. Quote it; never count the products array yourself. ${pageNote}`
              : "count is the exact number of active SKUs. Quote it; never count the products array yourself.",
            products: slim,
          }),
          summary: hasMore || offset > 0 ? `Listed ${slim.length} of ${total} active SKUs` : `Listed ${total} active SKUs`,
          count: total,
        };
      }
      case "search_products": {
        const query = typeof args.query === "string" ? args.query.trim() : "";
        if (!query) {
          return { ok: false, content: JSON.stringify({ error: "query is required" }), summary: "Missing query" };
        }
        const found = await searchProducts(shopId, query, {
          limit: typeof args.limit === "number" ? args.limit : undefined,
          includeInactive: args.include_inactive === true,
          ownerText,
        });
        const exactCodes = found.exactCodes ?? [];
        const note =
          exactCodes.length > 0
            ? "The owner typed the exact SKU code. These are the only products they meant; use the sku values exactly and do not ask which one."
            : found.count === 0
            ? "Nothing matched. Tell the owner nothing matched and ask for the product name or SKU code. Never invent a SKU."
            : found.ambiguous
              ? "Several SKUs fit. For a read-only question answer for all of them from results. Before any write, list the top 2 or 3 (name, price, stock) and ask which one. Never pick silently."
              : "Use the returned sku values exactly; never type a SKU that is not in results.";
        const exactLabel = found.results.map((row) => `${row.sku} (${row.name})`).join(", ");
        const sentence =
          exactCodes.length > 0
            ? `Exact SKU code match: ${exactLabel}.`
            : found.count === 0
            ? `No SKU matches "${query}".`
            : `Found ${found.count} SKU${found.count === 1 ? "" : "s"} matching "${query}".`;
        return {
          ok: true,
          content: JSON.stringify({
            query,
            count: found.count,
            returned: found.results.length,
            summary_sentence: sentence,
            ambiguous: found.ambiguous,
            ...(exactCodes.length > 0 ? { exact_match: found.results } : {}),
            degraded: found.degraded,
            note: found.degraded ? `${note} Smart matching is unavailable right now, so only name and nickname matches were searched.` : note,
            results: found.results,
          }),
          summary: exactCodes.length > 0 ? `Exact SKU code match: ${exactLabel}` : found.count === 0 ? `No match for "${query}"` : `Found ${found.count} for "${query}"`,
          ambiguous_skus: found.ambiguous && found.results.length > 1 ? found.results.map((row) => row.sku) : [],
          ...(found.results.length > 0 && (found.results.length === 1 || !found.ambiguous)
            ? { session_patch: { last_sku: found.results[0]!.sku, pick_skus: [] } }
            : found.ambiguous && found.results.length > 1
              ? { session_patch: { pick_skus: found.results.map((row) => row.sku) } }
              : {}),
        };
      }
      case "get_sku": {
        const sku =
          typeof args.sku === "string" && args.sku.trim()
            ? args.sku
            : session.last_sku || "";
        const product = await getProductBySku(shopId, sku);
        return {
          ok: true,
          content: JSON.stringify({ product }),
          summary: `Loaded ${product.sku}`,
          session_patch: { last_sku: String(product.sku) },
        };
      }
      case "list_vendors": {
        const vendors = await listVendors(shopId);
        const slim = vendors.map((row) => ({
          id: row.id,
          name: row.name,
          product_count: row.product_count,
          active: row.active,
        }));
        return {
          ok: true,
          content: JSON.stringify({ vendors: slim }),
          summary: `Listed ${slim.length} vendors`,
        };
      }
      case "create_sku":
        return proposeCreateSku(shopId, productInputFromArgs(args));
      case "update_sku": {
        const args = costInsteadOfPrice(ownerText, rawArgs);
        const sku =
          typeof args.sku === "string" && args.sku.trim()
            ? args.sku
            : session.last_sku || "";
        if (!sku.trim()) {
          return { ok: false, content: JSON.stringify({ error: "sku is required" }), summary: "Missing sku" };
        }
        const priceOnly =
          (typeof args.price_rupees === "number" || typeof args.price_paise === "number") &&
          args.name == null &&
          args.aliases == null &&
          args.add_aliases == null &&
          args.remove_aliases == null &&
          args.unit == null &&
          args.on_hand == null &&
          args.cost_rupees == null &&
          args.cost_paise == null &&
          args.safety_days == null &&
          args.supplier_id == null &&
          args.active == null &&
          args.substitute_group == null &&
          args.new_sku == null;
        if (priceOnly) return proposePriceUpdate(shopId, sku, args);
        return proposeUpdateSku(shopId, sku, args);
      }
      case "bulk_retire_skus":
        return proposeBulkRetire(shopId, args);
      case "bulk_set_substitute_groups":
        return proposeBulkSubstituteGroups(shopId, args);
      case "bulk_update_aliases":
        return proposeBulkAliases(shopId, args);
      case "bulk_import_skus":
        return proposeBulkImport(bulkItemsFromArgs(args));
      case "link_vendor_sku": {
        const sku =
          typeof args.sku === "string" && args.sku.trim()
            ? args.sku
            : session.last_sku || "";
        if (!sku.trim()) {
          return { ok: false, content: JSON.stringify({ error: "sku is required" }), summary: "Missing sku" };
        }
        const supplierId =
          typeof args.supplier_id === "string" && args.supplier_id.trim()
            ? args.supplier_id.trim()
            : undefined;
        const vendorName =
          typeof args.vendor_name === "string" && args.vendor_name.trim()
            ? args.vendor_name.trim()
            : undefined;
        const vendorId = await resolveVendorId(shopId, supplierId, vendorName);
        return proposeLinkVendor(shopId, sku, vendorId, costPaiseFromArgs(args));
      }
      case "undo_last_change":
        return proposeUndoLastChange(shopId, args);
      case "adjust_stock":
        return proposeAdjustStock(shopId, args, session);
      case "create_purchase_order":
        return proposeCreatePurchaseOrder(shopId, args, session);
      case "restock_sku":
        return proposeRestockSku(shopId, args, session);
      case "restock_matching":
        return proposeRestockMatchingPlan(shopId, args, session);
      case "bulk_price_change":
        return proposeBulkPriceChange(shopId, args);
      case "list_stock_alerts":
        return listStockAlertsTool(shopId);
      case "daily_sales":
        return dailySalesTool(shopId);
      case "list_recent_orders":
        return listRecentOrdersTool(shopId);
      case "draft_vendor_email":
        return draftVendorEmailTool(shopId, args, session);
      default: {
        const sales = await tryRunSalesTool(shopId, call);
        if (sales) return sales;
        const report = await tryRunReportTool(shopId, call);
        if (report) return report;
        const action = await tryRunActionTool(shopId, call);
        if (action) return action;
        const orderTool = await tryRunOrderTool(shopId, call, session, ownerText);
        if (orderTool) return orderTool;
        const payables = await tryRunVendorPayablesTool(shopId, call);
        if (payables) return payables;
        const expense = await tryRunExpenseTool(shopId, call);
        if (expense) return expense;
        const purchase = await tryRunCounterPurchaseTool(shopId, call, ownerText);
        if (purchase) return purchase;
        const counterOrder = await tryRunCounterOrderTool(shopId, call, ownerText);
        if (counterOrder) return counterOrder;
        const pricing = await tryRunPricingTool(shopId, call);
        if (pricing) return pricing;
        const brief = await tryRunBriefTool(shopId, call);
        if (brief) return brief;
        const exported = await tryRunExportTool(shopId, call);
        if (exported) return exported;
        return {
          ok: false,
          content: JSON.stringify({ error: `Unknown tool ${call.function.name}` }),
          summary: `Unknown tool ${call.function.name}`,
        };
      }
    }
  } catch (err) {
    if (err instanceof SieConfigError || err instanceof SieAuthError) throw err;
    const message = err instanceof Error ? err.message : "Tool failed";
    const status = err instanceof HttpError ? err.status : 500;
    return {
      ok: false,
      content: JSON.stringify({ error: message, status }),
      summary: message,
    };
  }
}

function userContent(
  text: string,
  imageDataUrl: string | null | undefined,
  language: OwnerReplyLanguage,
  draft: DraftSku | null,
): ChatMessage["content"] {
  const trimmed = text.trim();
  const draftLine = draft
    ? `Vision draft SKU: ${formatDraftSummary(draft)}. Mapped create fields: ${JSON.stringify(draftToProductInput(draft))}. Ask only for still-missing draft fields; then call create_sku.`
    : null;
  if (!imageDataUrl) {
    if (draftLine && trimmed) return `${trimmed}\n\n${draftLine}`;
    if (draftLine) return draftLine;
    return trimmed || "Please help with the catalogue.";
  }
  const parts: Array<{ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }> = [];
  const base = trimmed || photoPromptFallback(language);
  parts.push({
    type: "text",
    text: draftLine ? `${base}\n\n${draftLine}` : base,
  });
  parts.push({ type: "image_url", image_url: { url: imageDataUrl } });
  return parts;
}

function hasConfirmedMutation(trace: OwnerAssistantResult["tool_trace"]): boolean {
  return trace.some(
    (row) =>
      row.ok &&
      (row.name === "confirm_pending_action" ||
        row.name === "create_sku" ||
        row.name === "update_sku" ||
        row.name === "bulk_import_skus" ||
        row.name === "bulk_retire_skus" ||
        row.name === "bulk_update_aliases" ||
        row.name === "bulk_set_substitute_groups" ||
        row.name === "link_vendor_sku" ||
        row.name === "undo_last_change") &&
      !row.summary.startsWith("Awaiting confirm:"),
  );
}

/** True when a write names a SKU that came from an ambiguous search in this same turn, before the owner chose. */
function writesAmbiguousSku(call: ChatToolCall, ambiguous: string[]): boolean {
  if (ambiguous.length === 0) return false;
  let sku: unknown;
  try {
    sku = parseArgs(call.function.arguments).sku;
  } catch {
    return false;
  }
  return typeof sku === "string" && ambiguous.some((row) => row.toLowerCase() === sku.trim().toLowerCase());
}

function ambiguousWriteRejected(): ToolRunResult {
  return {
    ok: false,
    content: JSON.stringify({
      error: "That SKU came from an ambiguous search and the owner has not chosen it. List the top 2 or 3 matches (name, price, stock) and ask which one. Do not write yet.",
    }),
    summary: "Blocked: SKU not chosen after an ambiguous search",
  };
}

type RoutingMeta = { tier: RoutingTier; intent: string; modelCalled: boolean };

/** Owner AI entry point. Times every question and records which tier answered it (counts and latency only, never the text). */
export async function runOwnerAssistant(
  shopId: string,
  history: OwnerChatTurn[],
  userText: string,
  imageDataUrl?: string | null,
  options: OwnerAssistantOptions = {},
): Promise<OwnerAssistantResult> {
  const started = Date.now();
  const meta: RoutingMeta = { tier: "other", intent: "deterministic", modelCalled: false };
  try {
    return await runOwnerAssistantInner(shopId, history, userText, imageDataUrl, options, meta);
  } finally {
    recordRouting({ tier: meta.tier, intent: meta.intent, latencyMs: Date.now() - started, modelCalled: meta.modelCalled });
  }
}

async function runOwnerAssistantInner(
  shopId: string,
  history: OwnerChatTurn[],
  userText: string,
  imageDataUrl: string | null | undefined,
  options: OwnerAssistantOptions,
  meta: RoutingMeta,
): Promise<OwnerAssistantResult> {
  let session = normalizeSessionMemory(options.session ?? emptySessionMemory());
  const activityLines: string[] = [];
  const toolTrace: OwnerAssistantResult["tool_trace"] = [];
  let pendingAction: PendingOwnerAction | null = null;
  let recovery: OpsRecovery | null = null;
  const saved = await loadOwnerLanguageState(shopId);
  // A language chosen with /language is the shop's saved one and always wins over a client-sent default.
  const preferred = saved.locked ? saved.language : (options.preferred_language ?? saved.language);
  // "/language kannada" is answered here, before any tool or model call.
  const languageCommand = options.confirm_action || options.cancel_pending ? null : parseLanguageCommand(userText);
  if (languageCommand) {
    if (languageCommand.kind === "set") await saveOwnerLanguage(shopId, languageCommand.language);
    if (languageCommand.kind === "auto") await saveOwnerLanguage(shopId, null);
    const shown = languageCommand.kind === "set" ? languageCommand.language : preferred;
    const nowLocked = languageCommand.kind === "set" ? true : languageCommand.kind === "auto" ? false : saved.locked;
    meta.intent = "language_command";
    return {
      message: languageCommandReply(languageCommand, { language: shown, locked: nowLocked }),
      tool_trace: toolTrace,
      pending_action: null,
      activity_lines: activityLines,
      session,
      recovery: null,
    };
  }
  const language = resolveOwnerReplyLanguage(userText, history, preferred, saved.locked);
  let draft: DraftSku | null = null;

  const confirmAction = parsePendingAction(options.confirm_action);
  if (options.cancel_pending || (confirmAction && looksLikeCancellation(userText))) {
    return {
      message: ownerCancelledMessage(language),
      tool_trace: toolTrace,
      pending_action: null,
      activity_lines: activityLines,
      session,
      recovery: null,
    };
  }

  if (confirmAction && (options.confirm_action || looksLikeConfirmation(userText) || !userText.trim())) {
    const executed = await executeConfirmedAction(shopId, confirmAction);
    toolTrace.push({
      name: "confirm_pending_action",
      ok: executed.ok,
      summary: executed.summary,
    });
    session = mergeSessionMemory(session, executed.session_patch);
    if (executed.activity_lines && executed.activity_lines.length > 0) {
      activityLines.push(...executed.activity_lines);
    } else if (executed.activity_line) {
      activityLines.push(executed.activity_line);
    } else {
      const line = activityLineForTool("confirm_pending_action", executed.ok, executed.summary);
      if (line) activityLines.push(line);
    }
    recovery = executed.recovery ?? null;
    const failMessage = recovery
      ? (() => {
          const raw = recovery.message.replace(/^(Email failed|Step failed)\s*[—-]\s*/i, "").trim();
          const lead = recovery.tool === "send_vendor_email" ? "Email failed" : "Step failed";
          const hint = recovery.can_retry
            ? recovery.draft
              ? "Retry or copy the draft."
              : "Retry."
            : recovery.draft
              ? "Copy the draft or dismiss."
              : "Dismiss and try again.";
          return `${lead} — ${raw}. ${hint}`;
        })()
      : executed.summary || "That change could not be applied.";
    return {
      message: executed.ok ? executed.summary : failMessage,
      tool_trace: toolTrace,
      pending_action: recovery?.retry_action ?? null,
      activity_lines: activityLines,
      session,
      recovery,
    };
  }

  // Chat "yes" without a structured confirm payload cannot safely mutate.
  if (looksLikeConfirmation(userText) && !confirmAction && !imageDataUrl) {
    if (session.stock_pick) session = mergeSessionMemory(session, { stock_pick: null });
    return {
      message: ownerNoPendingMessage(language),
      tool_trace: toolTrace,
      pending_action: null,
      activity_lines: activityLines,
      session,
      recovery: null,
    };
  }

  // A bare "1" after a "which product?" list means that product: hand the model the SKU, not the digit.
  if (!imageDataUrl && !confirmAction) {
    const picked = await resolveNumberedPick(shopId, history, userText, session);
    const stockPick = session.stock_pick;
    if (stockPick && !picked && PICK_RE.test(userText.trim())) {
      // A number that is not on the list: keep the resolved lines and ask again instead of dropping them.
      return {
        message: ownerStockListText(language).badPick,
        tool_trace: toolTrace,
        pending_action: null,
        activity_lines: activityLines,
        session,
        recovery: null,
      };
    }
    // Any other reply is a new request, so the half-built stock list is dropped.
    if (stockPick) session = mergeSessionMemory(session, { stock_pick: null });
    if (picked && stockPick) {
      // "1" after a stock-list photo's which-one list: add the line to the ones already matched, one Confirm.
      const plan = await proposeStockPlan(shopId, [...stockPick.rest, { sku: picked.sku, delta: stockPick.delta }], session, language);
      session = mergeSessionMemory(plan.session, { pick_skus: [] });
      return {
        message: plan.pending ? ownerConfirmHint(language, plan.pending.summary) : plan.skipped.join("\n"),
        tool_trace: plan.trace,
        pending_action: plan.pending,
        activity_lines: activityLines,
        session,
        recovery: null,
      };
    }
    if (picked) {
      session = mergeSessionMemory(session, { last_sku: picked.sku, pick_skus: [] });
      userText = `${picked.request ? `${picked.request}\n` : ""}(The owner chose option ${picked.index} from your list: ${picked.name}, SKU ${picked.sku}. Apply the request above to SKU ${picked.sku} now, with the numbers the owner already gave. Do not search or ask which product again.)`;
    }
  }

  // Deterministic session follow-ups — do not rely on the model when last_sku is set.
  if (!imageDataUrl && session.last_sku) {
    const makeIt = parseMakeItOnHand(userText);
    if (makeIt != null) {
      const proposed = await friendlyNotFound(() => proposeAdjustStock(shopId, { sku: session.last_sku!, on_hand: makeIt }, session), language);
      toolTrace.push({ name: "adjust_stock", ok: proposed.ok, summary: proposed.summary });
      session = mergeSessionMemory(session, proposed.session_patch);
      pendingAction = proposed.pending ?? null;
      return {
        message: proposed.ok
          ? ownerConfirmHint(language, proposed.pending?.summary ?? proposed.summary)
          : proposed.summary,
        tool_trace: toolTrace,
        pending_action: pendingAction,
        activity_lines: activityLines,
        session,
        recovery: null,
      };
    }
    if (looksLikeRestockIt(userText)) {
      const proposed = await friendlyNotFound(() => proposeRestockSku(shopId, { sku: session.last_sku! }, session), language);
      toolTrace.push({ name: "restock_sku", ok: proposed.ok, summary: proposed.summary });
      session = mergeSessionMemory(session, proposed.session_patch);
      pendingAction = proposed.pending ?? null;
      return {
        message: proposed.ok
          ? ownerConfirmHint(language, proposed.pending?.summary ?? proposed.summary)
          : proposed.summary,
        tool_trace: toolTrace,
        pending_action: pendingAction,
        activity_lines: activityLines,
        session,
        recovery: null,
      };
    }
  }

  // Tier 1: simple read-only questions are answered from one owner tool with no model call. Anything unsure,
  // named, written, multi-part or "why" returns tier gemma and continues below unchanged.
  const route = routeOwnerQuestion(userText, { hasImage: Boolean(imageDataUrl), hasConfirmAction: Boolean(confirmAction) });
  const priorDraft = imageDataUrl ? null : recoverDraftFromHistory(history);
  if (route.tier === 1 && !priorDraft) {
    const fast = await runFastPath(shopId, route, language);
    if (fast) {
      meta.tier = "tier1";
      meta.intent = route.intent;
      return {
        message: fast.message,
        tool_trace: [{ name: fast.tool, ok: true, summary: fast.summary }],
        pending_action: null,
        activity_lines: activityLines,
        session,
        recovery: null,
        instant: true,
        tier: 1,
        suggestions: fast.suggestions,
      };
    }
  }

  if (!imageDataUrl && !confirmAction && !priorDraft && userText.trim()) {
    // Typed restock list ("Thums Up 750ml - 20, Sprite 750ml - 15"): same plan as the photo, no model call.
    const typed = parseStockList(userText);
    if (typed.isStockList && typed.lines.length >= 2) {
      meta.intent = "stock_list_text";
      return { ...(await stockPlanFromLines(shopId, typed, session, language)), activity_lines: activityLines, recovery: null };
    }
  }

  if (imageDataUrl) {
    // A photo of a written stock note is a restock request, not a product pack.
    const stockList = await stockListFromPhoto(shopId, imageDataUrl, session, language);
    if (stockList) {
      meta.intent = "stock_list_photo";
      return { ...stockList, activity_lines: activityLines, recovery: null };
    }
    draft = mergeDraftFromOwnerText(await extractDraftSkuFromImage(imageDataUrl), userText);
  } else {
    const prior = recoverDraftFromHistory(history);
    if (prior) {
      draft = mergeDraftFromOwnerText(prior, userText);
    }
  }

  if (draft && missingDraftFields(draft).length > 0) {
    return {
      message: askMissingDraftFields(missingDraftFields(draft), language, draft),
      tool_trace: toolTrace,
      pending_action: null,
      activity_lines: activityLines,
      session,
      recovery: null,
    };
  }

  const calendar = shopCalendar();
  let periodFix: PeriodCorrection | null = null;
  const messages: ChatMessage[] = [
    {
      role: "system",
      content: `${SYSTEM_PROMPT}\n${calendarPromptBlock(calendar)}\n${ownerLanguageSystemAddon(language)}\n\n${sessionPromptBlock(session)}`,
    },
    ...history
      .filter((turn) => turn.content.trim())
      .slice(-12)
      .map((turn) => ({ role: turn.role, content: turn.content.trim() })),
    { role: "user", content: userContent(userText, imageDataUrl, language, draft) },
  ];

  // Tier 2 hook: greetings, "what can you do" and "explain that" are logged as would_be_tier2. The model still answers.
  meta.tier = route.would_be_tier2 ? "would_be_tier2" : "gemma";
  meta.intent = route.would_be_tier2 ?? route.intent;

  let recoveredHallucination = false;
  let retriedConfirmAsk = false;
  let retriedTypedCode = false;
  let retriedLanguage = false;
  let cards: OwnerReplyCard[] = [];
  let listedSkuCount: number | null = null;
  let ambiguousSkus: string[] = [];
  const verifiedResults: VerifiedToolResult[] = [];

  let servingModel: string = models.chat;
  for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
    meta.modelCalled = true;
    options.onStatus?.(ownerThinkingStatus(servingModel));
    const completionBody = {
        model: servingModel,
        temperature: 0.2,
        max_tokens: 700,
        messages,
        tools: OWNER_ALL_TOOLS,
        tool_choice: "auto" as const,
    };
    let completion: Awaited<ReturnType<typeof chat>>;
    try {
      completion = await chat(completionBody, { timeoutMs: 90_000, retry: true });
    } catch (err) {
      const fallback = chatFallbacks.find((id) => id && id !== servingModel);
      if (!fallback || !shouldTryNextModel(err)) throw err;
      // The primary is down or too slow: the next model answers the rest of this question.
      servingModel = fallback;
      options.onStatus?.(ownerFallbackStatus(fallback));
      completion = await chat({ ...completionBody, model: fallback }, { timeoutMs: 45_000, retry: false });
    }

    if (completion.toolCalls.length === 0) {
      let body = stripUnsupportedScripts(stripAssistantMarkdown(completion.content.trim()));
      if (listedSkuCount !== null) body = correctSkuCount(body, listedSkuCount);
      body = checkReplyNumbers(body, verifiedResults, userText, language);
      if (periodFix) body = withRange(body, periodFix);
      if (claimsWriteSuccess(body) && !hasSuccessfulWrite(toolTrace) && !pendingAction && !isAnsweredReadQuestion(userText, toolTrace)) {
        if (!recoveredHallucination) {
          recoveredHallucination = true;
          messages.push({
            role: "assistant",
            content: body || completion.content.trim() || null,
          });
          messages.push({ role: "user", content: TOOL_NUDGE });
          continue;
        }
        body = honestNoWriteMessage(language);
      }
      if (!retriedTypedCode && !pendingAction && !confirmAction && !hasSuccessfulWrite(toolTrace) && (CODE_WRITE_WITH_NUMBER.test(userText) || CODE_WRITE_NO_NUMBER.test(userText))) {
        // The owner typed an exact SKU code with a write request but the model answered with a "which one?" list.
        const typedCodes = await activeSkuCodesNamedIn(shopId, userText);
        if (typedCodes.length > 0) {
          retriedTypedCode = true;
          messages.push({ role: "assistant", content: body || completion.content.trim() || null });
          messages.push({ role: "user", content: ownerTypedCodeNudge(typedCodes) });
          continue;
        }
      }
      if (RAW_NOT_FOUND.test(body) && !pendingAction) body = ownerProductNotFoundMessage(language);
      // A read tool answering the question only excuses the word "confirm" when the owner did not ask for a change.
      // "send reminders to everyone" or "reject the orders" with no pending action must never end in "Please Confirm".
      if (
        !pendingAction &&
        !confirmAction &&
        ((asksForConfirmation(body) && (!hasReadAnswer(toolTrace) || hasWriteVerb(userText))) || asksOwnerToConfirm(body))
      ) {
        // A text-only "please confirm" has no stored action behind it, so a later "Confirm" would find nothing.
        if (!retriedConfirmAsk) {
          retriedConfirmAsk = true;
          messages.push({ role: "assistant", content: body || completion.content.trim() || null });
          messages.push({ role: "user", content: CONFIRM_NUDGE });
          continue;
        }
        body = unpreparedConfirmMessage(language);
      }
      if (!pendingAction && !confirmAction && body && replyLanguageMismatch(body, language)) {
        // The reply is in another language or mixes scripts. The /language lock decided `language`, so the model redoes it once.
        if (!retriedLanguage) {
          retriedLanguage = true;
          messages.push({ role: "assistant", content: body });
          messages.push({ role: "user", content: languageRewriteNudge(language) });
          continue;
        }
      }
      if (pendingAction && claimsMutatingOpsSuccess(body) && !hasConfirmedMutation(toolTrace)) {
        body = ownerConfirmHint(language, pendingAction.summary);
      }
      if (
        pendingAction &&
        body &&
        (!bodyKeepsPlanNumbers(body, pendingAction.summary) ||
          bodyContradictsPlanNumbers(body, pendingAction.summary, userText) ||
          calledCostAPriceChange(body, pendingAction.summary))
      ) {
        // The model's prose dropped or changed a number of the plan (quantity, count), so show the plan's own summary.
        body = ownerConfirmHint(language, pendingAction.summary);
      }
      if (pendingAction && body && !/confirm|हाँ|ಹೌದು|haan/i.test(body)) {
        body = ownerConfirmHint(language, body);
      }
      const withActivity =
        activityLines.length > 0 && body && !activityLines.every((line) => bodyHasSentence(body, line))
          ? `${body}\n${activityLines.filter((line) => !bodyHasSentence(body, line)).join("\n")}`
          : body || activityLines.join("\n") || photoPromptFallback(language);
      return {
        message: withActivity || ownerGenericHelpMessage(language),
        tool_trace: toolTrace,
        pending_action: pendingAction,
        activity_lines: activityLines,
        session,
        recovery,
        model: servingModel,
        ...(cards.length > 0 ? { cards } : {}),
      };
    }

    recoveredHallucination = false;
    messages.push(completion.message);
    for (const modelCall of completion.toolCalls) {
      const fix = correctPeriodCall(userText, modelCall, calendar);
      if (fix) periodFix = fix;
      const corrected = fix ? fix.call : modelCall;
      // A SKU code the owner typed decides the product for every tool, whatever the model passed.
      const { call, typed } = await applyTypedSkuCode(shopId, corrected, userText, OWNER_ALL_TOOLS);
      options.onStatus?.(ownerToolStatus(call.function.name, servingModel));
      const result =
        !typed && SKU_WRITE_TOOLS.has(call.function.name) && writesAmbiguousSku(call, ambiguousSkus)
          ? ambiguousWriteRejected()
          : await runTool(shopId, call, session, userText);
      if (call.function.name === "search_products" && result.ok && result.ambiguous_skus) ambiguousSkus = result.ambiguous_skus;
      toolTrace.push({ name: call.function.name, ok: result.ok, summary: result.summary });
      if (result.ok) verifiedResults.push({ name: call.function.name, content: result.content });
      session = mergeSessionMemory(session, result.session_patch);
      if (call.function.name === "list_skus" && result.ok && typeof result.count === "number") listedSkuCount = result.count;
      if (result.cards) cards = result.cards;
      if (result.pending) pendingAction = mergePendingActions(pendingAction, result.pending);
      if (isAmbiguousToolContent(result.content)) {
        /* a "which one?" question is not something that was done, so it is not an activity line */
      } else if (result.activity_line) activityLines.push(result.activity_line);
      else {
        const line = activityLineForTool(call.function.name, result.ok, result.summary);
        if (line) activityLines.push(line);
      }
      messages.push({
        role: "tool",
        tool_call_id: call.id,
        content: result.content,
      });
    }
  }

  return {
    message: pendingAction
      ? ownerConfirmHint(language, pendingAction.summary)
      : replyLimitMessage(language, hasSuccessfulWrite(toolTrace)),
    tool_trace: toolTrace,
    pending_action: pendingAction,
    activity_lines: activityLines,
    session,
    recovery,
    ...(cards.length > 0 ? { cards } : {}),
  };
}
