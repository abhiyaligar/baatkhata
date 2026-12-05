/** Onboarding checklist derived from real shop state. */

export type OnboardingInput = {
  shopProfileSet: boolean;
  productCount: number;
  vendorCount: number;
  channelConnected: boolean;
  orderCount: number;
};

export type OnboardingStep = {
  id: "profile" | "products" | "vendor" | "channel" | "order";
  label: string;
  done: boolean;
  /** Owner tab to open for this step. */
  tab: string;
  href?: string;
};

export function onboardingSteps(input: OnboardingInput): OnboardingStep[] {
  return [
    { id: "profile", label: "Set your shop name and details", done: input.shopProfileSet, tab: "overview", href: "/settings" },
    { id: "products", label: "Add your products", done: input.productCount > 0, tab: "stock" },
    { id: "vendor", label: "Add a vendor for restock orders", done: input.vendorCount > 0, tab: "vendors" },
    { id: "channel", label: "Connect Telegram, WhatsApp or email", done: input.channelConnected, tab: "channels" },
    { id: "order", label: "Take your first order at the counter", done: input.orderCount > 0, tab: "orders" },
  ];
}

export function onboardingProgress(steps: readonly OnboardingStep[]): { done: number; total: number; complete: boolean } {
  const done = steps.filter((step) => step.done).length;
  return { done, total: steps.length, complete: done === steps.length };
}
