import { Command } from "commander";
import { afterEach, expect, it, vi } from "vitest";

import { createCheckoutLink, getBilling } from "@subscriber.dev/api-client/cli";

import { registerBillingCommand } from "../billing.js";

vi.mock("@subscriber.dev/api-client/cli", () => ({
  createCheckoutLink: vi.fn(),
  getBilling: vi.fn(),
}));
vi.mock("../../auth.js", () => ({ ensureLoggedIn: vi.fn() }));

const initialExitCode = process.exitCode;
afterEach(() => {
  process.exitCode = initialExitCode;
  vi.clearAllMocks();
});

async function upgrade(...options: string[]) {
  const program = new Command();
  registerBillingCommand(program);
  await program.parseAsync(
    ["billing", "upgrade", "growth", "--workspace", "example", ...options],
    { from: "user" },
  );
}

it.each([
  { status: 503, data: { message: "Billing unavailable" } },
  { status: 200, data: { plan: "business", interval: null } },
])(
  "stops before checkout when billing interval is unknown",
  async (response) => {
    vi.mocked(getBilling).mockResolvedValue(response as never);
    await upgrade();
    expect(getBilling).toHaveBeenCalledWith("example");
    expect(process.exitCode).toBe(1);
    expect(createCheckoutLink).not.toHaveBeenCalled();
  },
);

it.each([
  ["business", "year", "year"],
  ["free", null, "month"],
])(
  "preserves the billing interval for %s",
  async (plan, interval, expected) => {
    vi.mocked(getBilling).mockResolvedValue({
      status: 200,
      data: { plan, interval },
    } as never);
    vi.mocked(createCheckoutLink).mockResolvedValue({
      status: 200,
      data: { kind: "changed" },
    } as never);
    await upgrade();
    expect(createCheckoutLink).toHaveBeenCalledWith("example", {
      plan: "growth",
      interval: expected,
    });
  },
);

it("honors an explicit monthly choice without inferring an interval", async () => {
  vi.mocked(createCheckoutLink).mockResolvedValue({
    status: 200,
    data: { kind: "changed" },
  } as never);
  await upgrade("--monthly");
  expect(getBilling).not.toHaveBeenCalled();
  expect(createCheckoutLink).toHaveBeenCalledWith("example", {
    plan: "growth",
    interval: "month",
  });
});
