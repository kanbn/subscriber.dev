
export const PLANS = [
  { key: "free", subscribers: 1_000, monthly: 0 },
  { key: "starter", subscribers: 5_000, monthly: 29 },
  { key: "growth", subscribers: 10_000, monthly: 59 },
  { key: "scale", subscribers: 25_000, monthly: 99 },
  { key: "pro", subscribers: 50_000, monthly: 199 },
  { key: "business", subscribers: 100_000, monthly: 299 },
] as const;

export type Plan = (typeof PLANS)[number];
export type PlanKey = Plan["key"];
export type BillingInterval = "month" | "year";

export const PAID_PLANS = PLANS.filter((plan) => plan.monthly > 0);

export const FREE_SENDS_PER_MONTH = 10_000;

// Annual subscriptions use the existing Stripe catalog.
const annualPrices = {
  free: 0,
  starter: 190,
  growth: 390,
  scale: 790,
  pro: 1590,
  business: 2790,
} satisfies Record<PlanKey, number>;

export const yearlyPrice = (plan: Plan) => annualPrices[plan.key];

export const planByKey = (key: string) => PLANS.find((plan) => plan.key === key);

export const priceLookupKey = (key: PlanKey, interval: BillingInterval) =>
  `sub_${key}_${interval}`;

export function parseLookupKey(
  lookupKey: string | null | undefined,
): { plan: Plan; interval: BillingInterval } | null {
  const match = /^sub_([a-z]+)_(month|year)$/.exec(lookupKey ?? "");
  if (!match) return null;
  const plan = planByKey(match[1] ?? "");
  return plan ? { plan, interval: match[2] as BillingInterval } : null;
}

export const planForSubscribers = (count: number): Plan | null =>
  PLANS.find((plan) => count <= plan.subscribers) ?? null;
