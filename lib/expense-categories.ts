/** Expense categories and labels. Pure, with no database import, so the owner UI can use it. */
export const EXPENSE_CATEGORIES = ["tea_snacks", "transport", "electricity", "rent", "salary", "packing", "repairs", "other"] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  tea_snacks: "Tea and snacks",
  transport: "Transport",
  electricity: "Electricity",
  rent: "Rent",
  salary: "Salary",
  packing: "Packing",
  repairs: "Repairs",
  other: "Other",
};
