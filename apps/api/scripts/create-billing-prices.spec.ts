import { expect, it, vi } from "vitest";

const { listPrices, createPrice } = vi.hoisted(() => ({
  listPrices: vi.fn(),
  createPrice: vi.fn(),
}));

vi.mock("@subscriber.dev/stripe", () => ({
  createStripeClient: () => ({
    products: {
      list: () => [
        {
          id: "prod_starter",
          metadata: { app: "subscriber.dev", plan: "starter" },
        },
      ],
    },
    prices: { list: listPrices, create: createPrice },
  }),
}));

it("rejects a stale monthly amount even when the lookup key exists", async () => {
  listPrices.mockResolvedValue({
    data: [
      {
        id: "price_old",
        active: true,
        product: "prod_starter",
        currency: "usd",
        unit_amount: 1900,
        recurring: { interval: "month", interval_count: 1 },
      },
    ],
  });
  await expect(
    import("./create-billing-prices.js"),
  ).rejects.toThrow(/sub_starter_month.*USD 29\/month/);
  expect(createPrice).not.toHaveBeenCalled();
});
