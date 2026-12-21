import { describe, expect, it, vi } from "vitest";

import type { dbClient } from "@subscriber.dev/db/client";
import * as environmentIntegrationsRepo from "@subscriber.dev/db/repository/environmentIntegrations.repo";

import { InboundService } from "../inbound.service.js";

vi.mock("../sources/index.js", async () => ({
  INBOUND_SOURCES: {
    fake: (await import("./fakeSource.js")).fakeSource,
    stripe: (await import("../sources/stripe/stripe.source.js")).stripeSource,
  },
}));
vi.mock("@subscriber.dev/db/repository/environmentIntegrations.repo", () => ({
  listByEnvironment: vi.fn(),
}));

vi.mock("@subscriber.dev/db/repository/list.repo", () => ({
  topics: () => Promise.resolve([]),
}));
const db = {} as dbClient;
function integration(type: string, config: Record<string, unknown> = {}) {
  return {
    id: 1,
    type,
    environmentId: 10,
    encryptedSecret: "x",
    config,
    createdAt: new Date(),
    updatedAt: new Date(),
    createdBy: null,
    updatedBy: null,
    lastBounceCheckAt: null,
    priority: 1,
  };
}

describe("listTriggerSources", () => {
  it("lists every source with its events, and whether it's connected", async () => {
    vi.mocked(environmentIntegrationsRepo.listByEnvironment).mockResolvedValue([
      integration("fake"),
    ]);
    const { sources } = await new InboundService().listTriggerSources(db, 10);
    expect(sources).toHaveLength(2);
    expect(sources.find((item) => item.source === "fake")).toEqual({
      source: "fake",
      name: "Fake",
      connected: true,
      events: [{ name: "signed_up", label: "Signed up" }],
    });
  });

  it.each([
    [undefined, false],
    ["manual", true],
    ["automatic", true],
  ] as const)(
    "Stripe webhook status %s sets connected to %s",
    async (webhookStatus, connected) => {
      vi.mocked(
        environmentIntegrationsRepo.listByEnvironment,
      ).mockResolvedValue([integration("stripe", { webhookStatus })]);
      const { sources } = await new InboundService().listTriggerSources(db, 10);
      expect(sources.find((s) => s.source === "stripe")?.connected).toBe(
        connected,
      );
    },
  );

  it("reports a source that isn't set up as not connected", async () => {
    vi.mocked(environmentIntegrationsRepo.listByEnvironment).mockResolvedValue([
      integration("cloudflare"),
    ]);
    const { sources } = await new InboundService().listTriggerSources(db, 10);
    expect(sources.every((s) => !s.connected)).toBe(true);
  });
});
