import { createZodDto } from "nestjs-zod";
import { z } from "zod";

import { workflowBroadcastStatuses } from "@subscriber.dev/db/schema";

import { AudienceConditionSchema } from "../audienceQuery.js";

export const PreviewBroadcastResponseSchema = z.object({
  matchedCount: z.number(),
});

export const ListBroadcastsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export const BroadcastSummarySchema = z.object({
  publicId: z.string(),
  status: z
    .enum([...workflowBroadcastStatuses, "completed"])
    .describe(
      "completed: every matched subscriber has a run and no sends are pending.",
    ),
  matchedCount: z.number().nullable(),
  sendOverHours: z.number().nullable(),
  createdAt: z.iso.datetime(),
});

export const ListBroadcastsResponseSchema = z.object({
  broadcasts: z.array(BroadcastSummarySchema),
  limit: z.number(),
  offset: z.number(),
});

export const BroadcastDetailResponseSchema = BroadcastSummarySchema.extend({
  sentCount: z.number(),
  failedCount: z.number(),
  skippedCount: z.number(),
  pendingCount: z.number(),
  bouncedCount: z.number(),
  hardBounceCount: z.number(),
  softBounceCount: z.number(),
  successRate: z.number().nullable(),
});

export class BroadcastSummaryDto extends createZodDto(BroadcastSummarySchema) {}
export class PreviewBroadcastResponseDto extends createZodDto(
  PreviewBroadcastResponseSchema,
) {}
export class ListEnvironmentBroadcastsQueryDto extends createZodDto(
  ListBroadcastsQuerySchema.extend({
    q: z.string().trim().optional(),
  }),
) {}

export class ListEnvironmentBroadcastsResponseDto extends createZodDto(
  ListBroadcastsResponseSchema.extend({
    broadcasts: z.array(BroadcastSummarySchema.extend({ name: z.string() })),
  }),
) {}

const draftFields = z.strictObject({
  name: z.string().trim().min(1).max(255),
  subject: z.string().trim().min(1).max(500),
  body: z
    .string()
    .min(1)
    .refine((value) => value.trim().length > 0),
  layout: z.enum(["default", "none"]).optional(),
  previewText: z.string().max(255).optional(),
  fromName: z.string().max(255).optional(),
  replyTo: z.email().optional(),
  audience: AudienceConditionSchema,
  sendOverHours: z.number().positive().max(168).nullable().optional(),
});
export const CreateBroadcastSchema = draftFields.extend({
  send: z
    .boolean()
    .default(false)
    .describe(
      "Send immediately and permanently lock the content and audience. Omit to create a draft.",
    ),
  allowOverPlan: z
    .boolean()
    .optional()
    .describe(
      "Confirm sending above the current subscriber limit, which may increase your monthly bill.",
    ),
  idempotencyKey: z.string().trim().min(1).max(255).optional(),
});
export const UpdateBroadcastSchema = draftFields
  .partial()
  .extend({
    replyTo: z.email().nullable().optional(),
    fromName: z.string().max(255).nullable().optional(),
    previewText: z.string().max(255).nullable().optional(),
  })
  .refine(
    (value) => Object.keys(value).length > 0,
    "Provide at least one field",
  );
export class CreateBroadcastDto extends createZodDto(CreateBroadcastSchema) {}
export class UpdateBroadcastDto extends createZodDto(UpdateBroadcastSchema) {}
export class SendBroadcastDto extends createZodDto(
  z
    .strictObject({
      allowOverPlan: z
        .boolean()
        .optional()
        .describe(
          "Confirm sending above the current subscriber limit, which may increase your monthly bill.",
        ),
    })
    .default({}),
) {}
export class BroadcastResponseDto extends createZodDto(
  BroadcastDetailResponseSchema.extend({
    name: z.string(),
    audience: AudienceConditionSchema,
    subject: z.string().nullable(),
    body: z.string().nullable(),
    layout: z.enum(["default", "none"]).nullable(),
    previewText: z.string().nullable(),
    fromName: z.string().nullable(),
    replyTo: z.string().nullable(),
  }),
) {}
