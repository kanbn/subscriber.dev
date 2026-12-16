import { describe, expect, it, vi } from "vitest";

import type { dbClient } from "@subscriber.dev/db/client";
import {
  parseLookupKey,
  planByKey,
  planForSubscribers,
  priceLookupKey,
  yearlyPrice,
} from "@subscriber.dev/shared";

import {
  BillingService,
  broadcastPlanChange,
  ceilingFor,
  isStaleSubscription,
  MOVE_UP_AFTER_MS,
  moveUpTarget,
  renewalPlan,
} from "../billing.service.js";

const plan = (key: string) => {
  const found = planByKey(key);
  if (!found) throw new Error(key);
  return found;
};
const DAY = 24 * 60 * 60 * 1000;

describe("plans", () => {
  it("picks the cheapest plan that covers a subscriber count", () => {
    expect(planForSubscribers(0)?.key).toBe("free");
    expect(planForSubscribers(1_000)?.key).toBe("free");
    expect(planForSubscribers(1_001)?.key).toBe("starter");
    expect(planForSubscribers(100_000)?.key).toBe("business");
    expect(planForSubscribers(100_001)).toBeNull();
  });

  it("round-trips Stripe lookup keys", () => {
    expect(priceLookupKey("growth", "month")).toBe("sub_growth_month");
    expect(priceLookupKey("growth", "year")).toBe("sub_growth_year_v2");
    expect(parseLookupKey(priceLookupKey("growth", "month"))).toMatchObject({
      plan: { key: "growth" },
      interval: "month",
    });
    expect(parseLookupKey("sub_growth_year_v2")).toEqual(
      parseLookupKey("sub_growth_year"),
    );
    expect(parseLookupKey("sub_growth_year")).toMatchObject({
      plan: { key: "growth" },
      interval: "year",
    });
    expect(parseLookupKey("sub_nope_month")).toBeNull();
    expect(parseLookupKey("growth_month")).toBeNull();
    expect(parseLookupKey(null)).toBeNull();
  });

  it("prices a year at twelve monthly payments", () => {
    expect(
      yearlyPrice({ key: "growth", subscribers: 10_000, monthly: 59 }),
    ).toBe(708);
  });
});

describe("renewalPlan", () => {
  it("moves paid workspaces up and down with their list", () => {
    expect(renewalPlan(12_000)?.key).toBe("scale");
    expect(renewalPlan(4_000)?.key).toBe("starter");
  });

  it("never drops a paid workspace to free", () => {
    expect(renewalPlan(10)?.key).toBe("starter");
  });

  it("leaves lists past the largest plan to a custom deal", () => {
    expect(renewalPlan(150_000)).toBeNull();
  });
});

describe("ceilingFor", () => {
  it("holds the free plan at its own limit", () => {
    expect(ceilingFor(plan("free"))).toBe(1_000);
  });

  it("lets paid plans grow one plan up before holding sends", () => {
    expect(ceilingFor(plan("starter"))).toBe(10_000);
    expect(ceilingFor(plan("pro"))).toBe(100_000);
  });

  it("stops at the largest plan", () => {
    expect(ceilingFor(plan("business"))).toBe(100_000);
  });
});

describe("moveUpTarget", () => {
  const now = new Date("2026-10-10T12:00:00Z");
  const since = (days: number) => new Date(now.getTime() - days * DAY);

  it("waits 3 days over the limit before moving", () => {
    expect(moveUpTarget(plan("starter"), 6_000, since(2), now)).toBeNull();
    expect(moveUpTarget(plan("starter"), 6_000, since(3), now)?.key).toBe(
      "growth",
    );
  });

  it("moves at most one plan, however far over", () => {
    expect(moveUpTarget(plan("starter"), 90_000, since(5), now)?.key).toBe(
      "growth",
    );
  });

  it("does nothing under the limit, on free, or past the largest plan", () => {
    expect(moveUpTarget(plan("starter"), 5_000, since(5), now)).toBeNull();
    expect(moveUpTarget(plan("free"), 5_000, since(5), now)).toBeNull();
    expect(moveUpTarget(plan("business"), 150_000, since(5), now)).toBeNull();
  });

  it("needs a recorded start to the 3 days", () => {
    expect(moveUpTarget(plan("starter"), 6_000, null, now)).toBeNull();
    expect(MOVE_UP_AFTER_MS).toBe(3 * DAY);
  });
});

describe("isStaleSubscription", () => {
  const current = { stripeSubscriptionId: "sub_new", status: "active" };

  it("ignores a late cancellation of an old subscription", () => {
    expect(
      isStaleSubscription(current, { id: "sub_old", status: "canceled" }),
    ).toBe(true);
  });

  it("ignores another subscription while the current one is active", () => {
    expect(
      isStaleSubscription(current, { id: "sub_other", status: "active" }),
    ).toBe(true);
  });

  it("applies events for the current subscription", () => {
    expect(
      isStaleSubscription(current, { id: "sub_new", status: "canceled" }),
    ).toBe(false);
  });

  it("lets a new subscription replace a lapsed or missing one", () => {
    expect(
      isStaleSubscription(
        { stripeSubscriptionId: "sub_old", status: "unpaid" },
        { id: "sub_new", status: "active" },
      ),
    ).toBe(false);
    expect(
      isStaleSubscription(
        { stripeSubscriptionId: null, status: "canceled" },
        { id: "sub_new", status: "active" },
      ),
    ).toBe(false);
  });
});

describe("broadcast plan checks", () => {
  it("blocks a send over the remaining allowance even with plan confirmation", async () => {
    const service = new BillingService();
    const db = {} as dbClient;
    const check = vi
      .spyOn(service, "broadcastPreflight")
      .mockResolvedValue({ planChange: null, remainingSends: 2 });
    await expect(
      service.checkBroadcast(db, 1, 2, false),
    ).resolves.toBeUndefined();
    await expect(service.checkBroadcast(db, 1, 3, true)).rejects.toMatchObject({
      status: 409,
    });
    check.mockResolvedValue({ planChange: null, remainingSends: 0 });
    await expect(service.checkBroadcast(db, 1, 1, false)).rejects.toMatchObject(
      { status: 409 },
    );
  });
  it("checks the price again and requires explicit consent before a plan change", async () => {
    const service = new BillingService();
    const db = {} as dbClient;
    const change = broadcastPlanChange(plan("starter"), 6000, "month");
    const lookup = vi
      .spyOn(service, "broadcastPreflight")
      .mockResolvedValue({ planChange: change, remainingSends: null });
    await expect(
      service.checkBroadcast(db, 1, 6000, false, change),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      service.checkBroadcast(db, 1, 6000, true, null),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      service.checkBroadcast(db, 1, 6000, true, change),
    ).resolves.toBeUndefined();
    lookup.mockResolvedValue({
      planChange: broadcastPlanChange(plan("starter"), 6000, "year"),
      remainingSends: null,
    });
    await expect(
      service.checkBroadcast(db, 1, 6000, true, change),
    ).rejects.toMatchObject({ status: 409 });
    lookup.mockResolvedValue({
      planChange: broadcastPlanChange(plan("free"), 6000, "month"),
      remainingSends: 10000,
    });
    await expect(
      service.checkBroadcast(db, 1, 6000, true),
    ).rejects.toMatchObject({ status: 409 });
  });

  it("distinguishes allowed sends, automatic upgrades and hard limits", () => {
    expect(broadcastPlanChange(plan("free"), 1000, "month")).toBeNull();
    expect(broadcastPlanChange(plan("free"), 1001, "month")).toMatchObject({
      action: "upgrade",
      plan: "starter",
      price: 29,
    });
    expect(broadcastPlanChange(plan("starter"), 5001, "month")).toEqual({
      action: "confirm",
      limit: 5000,
      plan: "growth",
      price: 59,
      interval: "month",
    });
    expect(broadcastPlanChange(plan("starter"), 10000, "year")).toMatchObject({
      action: "confirm",
      plan: "growth",
      price: 708,
    });
    expect(broadcastPlanChange(plan("starter"), 10001, "month")).toMatchObject({
      action: "upgrade",
      plan: "scale",
    });
    expect(
      broadcastPlanChange(plan("business"), 100001, "month"),
    ).toMatchObject({ action: "upgrade", plan: null, price: null });
  });
});
