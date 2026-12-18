import type { TestingModule } from "@nestjs/testing";
import { Test } from "@nestjs/testing";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AnalyticsController } from "../analytics.controller.js";
import { AnalyticsService } from "../analytics.service.js";

vi.mock("@subscriber.dev/db/client", () => ({
  createDrizzleClient: vi.fn().mockReturnValue({}),
}));

const mockEnvironment = {
  id: 10,
  publicId: "env_abc",
  workspaceId: 1,
  name: "Production",
  slug: "production",
};

const mockService = {
  getAnalytics: vi.fn(),
  getDashboardAnalytics: vi.fn(),
};

let controller: AnalyticsController;

beforeEach(async () => {
  vi.clearAllMocks();

  const module: TestingModule = await Test.createTestingModule({
    controllers: [AnalyticsController],
    providers: [{ provide: AnalyticsService, useValue: mockService }],
  }).compile();

  controller = module.get(AnalyticsController);
});

describe("getAnalytics", () => {
  it("delegates to the service with the resolved environment id and days", async () => {
    mockService.getAnalytics.mockResolvedValue({ days: 30 });

    const result = await controller.getAnalytics(mockEnvironment, {
      days: 30,
    });

    expect(result).toEqual({ days: 30 });
    expect(mockService.getAnalytics).toHaveBeenCalledWith(
      expect.anything(),
      10,
      30,
    );
  });
});

it("scopes dashboard activity to the resolved environment and period", async () => {
  mockService.getDashboardAnalytics.mockResolvedValue({ activity: [] });
  const result = await controller.getDashboardAnalytics(mockEnvironment, {
    days: 7,
    channel: "webhook",
  });
  expect(result).toEqual({ activity: [] });
  expect(mockService.getDashboardAnalytics).toHaveBeenCalledWith(
    expect.anything(),
    10,
    7,
    "webhook",
  );
});
