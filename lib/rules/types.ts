/** Line outcome from stock on hand. */
export type StockDecisionCode = "accept" | "part_fill" | "hold";

export interface StockDecision {
  decision: StockDecisionCode;
  fulfilledQty: number;
}

/** One of the seven days used for average sales and confidence. */
export interface DailyQty {
  qty: number;
  isObserved: boolean;
}

export interface ReorderInput {
  onHand: number;
  dailyQty: readonly DailyQty[];
  leadTimeDays: number;
  safetyDays: number;
  /** Catalogue unit price. Integer paise. */
  unitPricePaise: number;
  /** Optional multiplier on average daily sales for weekday/trend. Default 1. */
  demandFactor?: number;
  /** Optional note explaining demandFactor, shown in the confidence reason. */
  demandNote?: string | null;
}

export interface ReorderPlan {
  shouldReorder: boolean;
  /** Sum of the seven daily quantities divided by 7. */
  avgDaily: number;
  /**
   * On-hand divided by average daily sales.
   * Null when average daily sales are 0, because cover is not defined.
   */
  daysCover: number | null;
  /** Whole units to order. Never negative. */
  suggestedQty: number;
  /** Observed days divided by 7. */
  confidence: number;
  /** Suggested quantity times unit price, rounded to integer paise. */
  lineCostPaise: number;
  /** Confidence as a whole percent, 0 to 100. */
  confidencePercent: number;
  /** One line saying why confidence is what it is, including any weekday/trend note. */
  confidenceReason: string;
  /** Plain sentence with days of cover and suggested quantity. */
  explanation: string;
}

export type AutonomyBlockReason =
  | "disabled"
  | "no_sales"
  | "over_cap"
  | "low_confidence"
  | "sku_blocked"
  | "daily_cap";

export interface AutonomyInput {
  enabled: boolean;
  lineCostPaise: number;
  maxPaise: number;
  confidence: number;
  minConfidence: number;
  hasSales: boolean;
  /** Per-SKU override. `blocked` always asks the owner; `maxPaise` tightens the cap for this SKU. */
  skuRule?: { blocked: boolean; maxPaise: number | null } | null;
  /** Total auto-created line cost allowed per shop day. Null or undefined means no daily cap. */
  dailyCapPaise?: number | null;
  /** Auto-created line cost already used today, not counting this line. */
  spentTodayPaise?: number;
}

export interface AutonomyDecision {
  allowed: boolean;
  /** Null when auto-create is allowed. */
  reason: AutonomyBlockReason | null;
}
