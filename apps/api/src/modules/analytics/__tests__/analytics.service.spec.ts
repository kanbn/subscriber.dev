import { beforeEach, describe, expect, it, vi } from "vitest";

import type { dbClient } from "@subscriber.dev/db/client";
import * as analyticsRepo from "@subscriber.dev/db/repository/analytics.repo";
import * as subscriberRepo from "@subscriber.dev/db/repository/subscriber.repo";

import { AnalyticsService } from "../analytics.service.js";

vi.mock("@subscriber.dev/db/repository/analytics.repo", () => ({
  getEnvironmentStepCounts: vi.fn(),
  getDailySendOutcomes: vi.fn(),
  getDailySubscriberChanges: vi.fn(),
  getDailyUnsubscribes: vi.fn(),
  getUnsubscribeTrackingStart: vi.fn(),
  getEnvironmentBounceBreakdown: vi.fn(),
}));

vi.mock("@subscriber.dev/db/repository/subscriber.repo", () => ({
  getSubscriberCounts: vi.fn(),
  getOptedOutCounts: vi.fn(),
}));

const mockDb = {} as dbClient;

let service: AnalyticsService;

beforeEach(() => {
  vi.clearAllMocks();
  service = new AnalyticsService();
  vi.mocked(analyticsRepo.getDailySubscriberChanges).mockResolvedValue([]);
  vi.mocked(subscriberRepo.getSubscriberCounts).mockResolvedValue({
    total: 100,
    newInPeriod: 10,
  });
  vi.mocked(subscriberRepo.getOptedOutCounts).mockResolvedValue({
    total: 8,
    recent: 2,
  });
  vi.mocked(analyticsRepo.getEnvironmentStepCounts).mockResolvedValue({
    pending: 3,
    sent: 90,
    skipped: 1,
    failed: 6,
    cancelled: 0,
    bounced: 4,
  });
  vi.mocked(analyticsRepo.getEnvironmentBounceBreakdown).mockResolvedValue({
    hard: 3,
    soft: 1,
  });
});

describe("getAnalytics", () => {
  it("assembles subscriber, send, and bounce stats into one response", async () => {
    const result = await service.getAnalytics(mockDb, 10, 30);

    expect(result).toEqual({
      days: 30,
      subscribers: {
        total: 100,
        newInPeriod: 10,
        optedOut: 8,
        optedOutInPeriod: 2,
      },
      sends: {
        sent: 90,
        failed: 6,
        skipped: 1,
        pending: 3,
        bounced: 4,
        successRate: 90 / 96,
      },
      bounces: { hard: 3, soft: 1 },
    });
  });

  it("passes a sinceDate roughly `days` ago to the period-scoped repo calls", async () => {
    const before = Date.now() - 30 * 24 * 60 * 60 * 1000;
    await service.getAnalytics(mockDb, 10, 30);
    const after = Date.now() - 30 * 24 * 60 * 60 * 1000;

    const [, , sinceDateArg] = vi.mocked(subscriberRepo.getSubscriberCounts)
      .mock.calls[0];
    expect(sinceDateArg.getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(sinceDateArg.getTime()).toBeLessThanOrEqual(after + 1000);
  });

  it("returns a null successRate when there have been no sends or failures yet", async () => {
    vi.mocked(analyticsRepo.getEnvironmentStepCounts).mockResolvedValue({
      pending: 5,
      sent: 0,
      skipped: 0,
      failed: 0,
      cancelled: 0,
      bounced: 0,
    });

    const result = await service.getAnalytics(mockDb, 10, 30);

    expect(result.sends.successRate).toBeNull();
  });

  it("gives a successRate of 1 when everything attempted has sent successfully", async () => {
    vi.mocked(analyticsRepo.getEnvironmentStepCounts).mockResolvedValue({
      pending: 0,
      sent: 50,
      skipped: 0,
      failed: 0,
      cancelled: 0,
      bounced: 0,
    });

    const result = await service.getAnalytics(mockDb, 10, 30);

    expect(result.sends.successRate).toBe(1);
  });
});

describe("getDashboardAnalytics", () => {
  it("queries only webhook steps and skips email opt-outs for webhooks", async () => {
    const day = new Date().toISOString().slice(0, 10);
    vi.mocked(analyticsRepo.getDailySendOutcomes).mockResolvedValue([
      { day, status: "sent", total: 8 },
      { day, status: "failed", total: 2 },
    ]);
    const data = await service.getDashboardAnalytics(mockDb, 10, 1, "webhook");
    expect(analyticsRepo.getDailySendOutcomes).toHaveBeenCalledWith(
      mockDb,
      10,
      expect.any(Object),
      "webhook",
    );
    expect(analyticsRepo.getUnsubscribeTrackingStart).not.toHaveBeenCalled();
    expect(analyticsRepo.getDailyUnsubscribes).not.toHaveBeenCalled();
    expect(data.activity).toEqual([
      {
        day,
        subscriberTotal: 100,
        sent: 8,
        failed: 2,
        bounced: 0,
        unsubscribed: null,
        skipped: 0,
      },
    ]);
  });

  it("fills missing UTC days and excludes bounces from sent totals in both periods", async () => {
    const now = new Date("2026-01-02T13:00:00Z");
    vi.useFakeTimers().setSystemTime(now);
    try {
      vi.mocked(analyticsRepo.getDailySendOutcomes).mockResolvedValue([
        { day: "2025-12-28", status: "sent", total: 6 },
        { day: "2025-12-30", status: "bounced", total: 2 },
        { day: "2025-12-30", status: "failed", total: 1 },
        { day: "2025-12-31", status: "sent", total: 3 },
        { day: "2025-12-31", status: "bounced", total: 1 },
        { day: "2026-01-02", status: "failed", total: 2 },
        { day: "2026-01-02", status: "skipped", total: 5 },
      ]);
      vi.mocked(analyticsRepo.getDailyUnsubscribes).mockResolvedValue([
        { day: "2026-01-01", total: 2 },
      ]);
      vi.mocked(analyticsRepo.getDailySubscriberChanges).mockResolvedValue([
        { day: "2026-01-01", change: 4 },
        { day: "2026-01-01", change: -1 },
        { day: "2026-01-02", change: -2 },
      ]);
      const trackingStart = new Date("2026-01-01T12:00:00Z");
      vi.mocked(analyticsRepo.getUnsubscribeTrackingStart).mockResolvedValue(
        trackingStart,
      );
      const data = await service.getDashboardAnalytics(mockDb, 10, 3);
      expect(data.unsubscribeTrackingStartedAt).toBe(
        trackingStart.toISOString(),
      );
      expect(analyticsRepo.getDailySendOutcomes).toHaveBeenCalledWith(
        mockDb,
        10,
        {
          previousStart: new Date("2025-12-28T00:00:00Z"),
          previousEnd: new Date("2025-12-30T13:00:00Z"),
          start: new Date("2025-12-31T00:00:00Z"),
          end: now,
        },
        "email",
      );
      expect(subscriberRepo.getSubscriberCounts).toHaveBeenCalledWith(
        mockDb,
        10,
        new Date("2025-12-31T00:00:00Z"),
      );
      expect(analyticsRepo.getDailyUnsubscribes).toHaveBeenCalledWith(
        mockDb,
        10,
        new Date("2025-12-31T00:00:00Z"),
        now,
      );
      expect(data.previousSent).toBe(6);
      expect(data.activity).toEqual([
        {
          day: "2025-12-31",
          subscriberTotal: 99,
          unsubscribed: null,
          sent: 3,
          bounced: 1,
          failed: 0,
          skipped: 0,
        },
        {
          day: "2026-01-01",
          subscriberTotal: 102,
          unsubscribed: 2,
          sent: 0,
          bounced: 0,
          failed: 0,
          skipped: 0,
        },
        {
          day: "2026-01-02",
          subscriberTotal: 100,
          unsubscribed: 0,
          sent: 0,
          bounced: 0,
          failed: 2,
          skipped: 5,
        },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });
});
