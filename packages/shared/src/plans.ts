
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

export const yearlyPrice = (plan: Plan) => plan.monthly * 12;

export const planByKey = (key: string) => PLANS.find((plan) => plan.key === key);

export const priceLookupKey = (key: PlanKey, interval: BillingInterval) =>
  interval === "year" ? `sub_${key}_year_v2` : `sub_${key}_month`;

export function parseLookupKey(
  lookupKey: string | null | undefined,
): { plan: Plan; interval: BillingInterval } | null {
  const match = /^sub_([a-z]+)_(month|year(?:_v2)?)$/.exec(lookupKey ?? "");
  if (!match) return null;
  const plan = planByKey(match[1] ?? "");
  return plan ? { plan, interval: match[2] === "month" ? "month" : "year" } : null;
}

export const planForSubscribers = (count: number): Plan | null =>
  PLANS.find((plan) => count <= plan.subscribers) ?? null;

export const paidPlanForSubscribers = (count: number): Plan | null =>
  PAID_PLANS.find((plan) => count <= plan.subscribers) ?? null;
