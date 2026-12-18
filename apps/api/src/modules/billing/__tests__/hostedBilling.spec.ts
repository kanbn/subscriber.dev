import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { dbClient } from "@subscriber.dev/db/client";
import type { WorkspaceBilling } from "@subscriber.dev/db/repository/billing.repo";
import type { Stripe } from "@subscriber.dev/stripe";
import * as repo from "@subscriber.dev/db/repository/billing.repo";
import { createStripeClient } from "@subscriber.dev/stripe";

import { BillingService } from "../billing.service.js";

vi.mock("@subscriber.dev/stripe", () => ({ createStripeClient: vi.fn() }));
vi.mock("@subscriber.dev/db/repository/billing.repo", () => ({
  getBillingForWorkspace: vi.fn(),
  tryCheckout: vi.fn(),
  upsertBilling: vi.fn(),
}));

const db = {} as dbClient;
const workspace = { id: 42, publicId: "ws_demo", name: "Demo" };
const user = { email: "test@example.com" };
const service = new BillingService();
const open = () => service.createHostedBillingLink(db, workspace, user);
const checkout = vi.fn();
const portal = vi.fn();
const prices = vi.fn();
const subscriptions = vi.fn();
const returnUrl = "https://example.com/overview?workspacePublicId=ws_demo";

beforeEach(() => {
  vi.stubEnv("BILLING_ENABLED", "true");
  vi.stubEnv("STRIPE_SECRET_KEY", "mock");
  vi.stubEnv("NEXT_PUBLIC_BASE_URL", "https://example.com/");
  vi.mocked(repo.getBillingForWorkspace).mockResolvedValue(undefined);
  vi.mocked(repo.tryCheckout).mockImplementation((db, _workspaceId, run) =>
    run(db),
  );
  vi.spyOn(service, "billedCount").mockResolvedValue(120);
  vi.mocked(createStripeClient).mockReturnValue({
    billingPortal: {
      sessions: {
        create: portal.mockResolvedValue({
          url: "https://billing.stripe.com/test",
        }),
      },
    },
    subscriptions: { list: subscriptions.mockReturnValue([]) },
    customers: { create: vi.fn().mockResolvedValue({ id: "cus_demo" }) },
    prices: {
      list: prices.mockResolvedValue({ data: [{ id: "price_demo" }] }),
    },
    checkout: {
      sessions: {
        list: vi.fn().mockReturnValue([]),
        create: checkout.mockResolvedValue({
          url: "https://checkout.stripe.com/test",
        }),
      },
    },
  } as unknown as Stripe);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

describe("dashboard billing", () => {
  it.each([
    [0, "starter"],
    [5000, "starter"],
    [5001, "growth"],
    [100000, "business"],
  ] as const)(
    "opens monthly checkout for %i subscribers",
    async (count, plan) => {
      vi.spyOn(service, "billedCount").mockResolvedValue(count);
      expect((await open()).kind).toBe("checkout");
      expect(prices).toHaveBeenCalledWith({
        lookup_keys: [`sub_${plan}_month`],
        active: true,
      });
      expect(checkout).toHaveBeenCalledWith(
        expect.objectContaining({
          customer: "cus_demo",
          success_url: returnUrl,
          cancel_url: returnUrl,
        }),
      );
      expect(portal).not.toHaveBeenCalled();
    },
  );

  it.each(["active", "trialing", "past_due", "unpaid", "paused"])(
    "only opens the portal for %s subscriptions",
    async (status) => {
      vi.mocked(repo.getBillingForWorkspace).mockResolvedValue({
        status,
        stripeSubscriptionId: "sub_demo",
        stripeCustomerId: "cus_demo",
      } as WorkspaceBilling);
      expect((await open()).kind).toBe("portal");
      expect(portal).toHaveBeenCalledWith({
        customer: "cus_demo",
        return_url: returnUrl,
      });
      expect(checkout).not.toHaveBeenCalled();
      expect(subscriptions).not.toHaveBeenCalled();
    },
  );

  it("checks Stripe before starting another checkout while webhook delivery is pending", async () => {
    vi.mocked(repo.getBillingForWorkspace).mockResolvedValue({
      stripeCustomerId: "cus_demo",
    } as WorkspaceBilling);
    subscriptions.mockReturnValue([
      ...Array.from({ length: 10 }, () => ({ status: "canceled" })),
      { status: "active" },
    ]);
    expect((await open()).kind).toBe("portal");
    expect(checkout).not.toHaveBeenCalled();
  });

  it("reuses the customer after cancellation", async () => {
    vi.mocked(repo.getBillingForWorkspace).mockResolvedValue({
      stripeCustomerId: "cus_returning",
      status: "canceled",
    } as WorkspaceBilling);
    subscriptions.mockReturnValue([{ status: "canceled" }]);
    expect((await open()).kind).toBe("checkout");
    expect(checkout).toHaveBeenCalledWith(
      expect.objectContaining({ customer: "cus_returning" }),
    );
    expect(repo.upsertBilling).not.toHaveBeenCalled();
  });

  it("keeps the original non-dashboard checkout return pages", async () => {
    await service.createCheckoutLink(db, workspace, user, "starter", "month");
    expect(checkout).toHaveBeenCalledWith(
      expect.objectContaining({
        success_url: "https://example.com/billing?status=success",
        cancel_url: "https://example.com/billing?status=cancelled",
      }),
    );
  });

  it("rejects concurrent checkouts before creating another customer", async () => {
    vi.mocked(repo.tryCheckout).mockResolvedValueOnce(null);
    await expect(open()).rejects.toMatchObject({ status: 409 });
    expect(repo.tryCheckout).toHaveBeenCalledWith(
      db,
      workspace.id,
      expect.any(Function),
    );
    expect(repo.upsertBilling).not.toHaveBeenCalled();
    expect(checkout).not.toHaveBeenCalled();
  });

  it("does not sell an undersized plan", async () => {
    vi.spyOn(service, "billedCount").mockResolvedValue(100001);
    await expect(open()).rejects.toMatchObject({ status: 400 });
    expect(checkout).not.toHaveBeenCalled();
  });

  it("does not create a session when billing is off", async () => {
    vi.stubEnv("BILLING_ENABLED", "false");
    await expect(open()).rejects.toMatchObject({ status: 404 });
    expect(createStripeClient).not.toHaveBeenCalled();
  });
});
