import { Injectable } from "@nestjs/common";

import type { dbClient } from "@subscriber.dev/db/client";
import * as analyticsRepo from "@subscriber.dev/db/repository/analytics.repo";
import * as subscriberRepo from "@subscriber.dev/db/repository/subscriber.repo";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

@Injectable()
export class AnalyticsService {
  async getAnalytics(db: dbClient, environmentId: number, days: number) {
    const sinceDate = new Date(Date.now() - days * MS_PER_DAY);

    const [subscriberCounts, optedOutCounts, stepCounts, bounceBreakdown] =
      await Promise.all([
        subscriberRepo.getSubscriberCounts(db, environmentId, sinceDate),
        subscriberRepo.getOptedOutCounts(db, environmentId, sinceDate),
        analyticsRepo.getEnvironmentStepCounts(db, environmentId),
        analyticsRepo.getEnvironmentBounceBreakdown(db, environmentId),
      ]);

    const totalAttempted = stepCounts.sent + stepCounts.failed;

    return {
      days,
      subscribers: {
        total: subscriberCounts.total,
        newInPeriod: subscriberCounts.newInPeriod,
        optedOut: optedOutCounts.total,
        optedOutInPeriod: optedOutCounts.recent,
      },
      sends: {
        sent: stepCounts.sent,
        failed: stepCounts.failed,
        skipped: stepCounts.skipped,
        pending: stepCounts.pending,
        bounced: stepCounts.bounced,
        successRate:
          totalAttempted > 0 ? stepCounts.sent / totalAttempted : null,
      },
      bounces: bounceBreakdown,
    };
  }

  async getDashboardAnalytics(
    db: dbClient,
    environmentId: number,
    days: number,
    channel: "email" | "webhook" = "email",
  ) {
    const now = new Date();
    const today = new Date(now).setUTCHours(0, 0, 0, 0);
    const start = today - (days - 1) * MS_PER_DAY;
    // Compare through the same time of day, including only the elapsed part of today.
    const shift = days * MS_PER_DAY;
    const previousStart = new Date(start - shift);
    const previousEnd = new Date(now.getTime() - shift);
    const [subscribers, rows, unsubscribes, changes, trackingStart] =
      await Promise.all([
        subscriberRepo.getSubscriberCounts(db, environmentId, new Date(start)),
        analyticsRepo.getDailySendOutcomes(
          db,
          environmentId,
          { start: new Date(start), end: now, previousStart, previousEnd },
          channel,
        ),
        channel === "email"
          ? analyticsRepo.getDailyUnsubscribes(
              db,
              environmentId,
              new Date(start),
              now,
            )
          : [],
        analyticsRepo.getDailySubscriberChanges(
          db,
          environmentId,
          new Date(start),
          now,
        ),
        channel === "email"
          ? analyticsRepo.getUnsubscribeTrackingStart(db, environmentId)
          : null,
      ]);
    const trackingDay = trackingStart?.toISOString().slice(0, 10);
    const activity = Array.from({ length: days }, (_, i) => {
      const day = new Date(start + i * MS_PER_DAY).toISOString().slice(0, 10);
      return {
        day,
        subscriberTotal: 0,
        unsubscribed: trackingDay && day >= trackingDay ? 0 : null,
        sent: 0,
        failed: 0,
        bounced: 0,
        skipped: 0,
      };
    });
    // Work backwards from the current total to each UTC day's closing count.
    const net = new Map<string, number>();
    for (const { day, change } of changes)
      net.set(day, (net.get(day) ?? 0) + change);
    let total = subscribers.total;
    for (const point of [...activity].reverse()) {
      point.subscriberTotal = total;
      total -= net.get(point.day) ?? 0;
    }
    const byDay = new Map(activity.map((point) => [point.day, point]));
    for (const { day, total } of unsubscribes) {
      const point = byDay.get(day);
      if (point && point.unsubscribed !== null) point.unsubscribed = total;
    }
    let previousSent = 0;
    for (const { day, status, total } of rows) {
      const point = byDay.get(day);
      const sent = status === "sent";
      if (!point) {
        if (sent) previousSent += total;
        continue;
      }
      if (sent) point.sent += total;
      if (status === "bounced" || status === "failed" || status === "skipped")
        point[status] += total;
    }
    return {
      subscribers,
      previousSent,
      activity,
      unsubscribeTrackingStartedAt: trackingStart?.toISOString() ?? null,
    };
  }
}
