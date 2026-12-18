import { createZodDto } from "nestjs-zod";
import { z } from "zod";

export const GetAnalyticsQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(365).default(30),
});

export const AnalyticsResponseSchema = z.object({
  days: z.number(),
  subscribers: z.object({
    total: z.number(),
    newInPeriod: z.number(),
    optedOut: z.number(),
    optedOutInPeriod: z.number(),
  }),
  sends: z.object({
    sent: z.number(),
    failed: z.number(),
    skipped: z.number(),
    pending: z.number(),
    bounced: z.number(),
    successRate: z.number().nullable(),
  }),
  bounces: z.object({
    hard: z.number(),
    soft: z.number(),
  }),
});

export class GetAnalyticsQueryDto extends createZodDto(
  GetAnalyticsQuerySchema,
) {}
export class AnalyticsResponseDto extends createZodDto(
  AnalyticsResponseSchema,
) {}

export const dashboardChannel = z.enum(["email", "webhook"]);
export class DashboardQueryDto extends createZodDto(
  GetAnalyticsQuerySchema.extend({
    channel: dashboardChannel.default("email"),
  }),
) {}

export class DashboardAnalyticsDto extends createZodDto(
  z.object({
    subscribers: z.object({ total: z.number(), newInPeriod: z.number() }),
    previousSent: z.number(),
    unsubscribeTrackingStartedAt: z.iso.datetime().nullable(),
    activity: z.array(
      z.object({
        day: z.string(),
        subscriberTotal: z
          .number()
          .describe(
            "Subscriber count at the end of this UTC day, or now for today.",
          ),
        unsubscribed: z
          .number()
          .nullable()
          .describe(
            "Unique subscribers per UTC day who opted out via email links or one-click. Null before tracking began and for other channels.",
          ),
        sent: z.number(),
        failed: z.number(),
        bounced: z.number(),
        skipped: z.number(),
      }),
    ),
  }),
) {}
