import { createZodDto } from "nestjs-zod";
import { z } from "zod";

export class ListSubscriberActivityQueryDto extends createZodDto(
  z.object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
  }),
) {}

export class ListSubscriberActivityResponseDto extends createZodDto(
  z.object({
    activity: z.array(
      z.object({
        type: z.enum([
          "email_sent",
          "email_bounced",
          "workflow_started",
          "workflow_completed",
          "workflow_cancelled",
          "email_enabled",
          "email_disabled",
          "list_subscribed",
          "list_unsubscribed",
          "tag_added",
          "tag_removed",
        ]),
        occurredAt: z.iso.datetime(),
        emailPublicId: z.string().nullable(),
        subject: z.string().nullable(),
        hasPreview: z.boolean(),
        source: z
          .object({
            type: z.enum(["workflow", "broadcast", "list"]),
            name: z.string(),
            publicId: z
              .string()
              .nullable()
              .describe(
                "Public ID of the source, or null when unavailable or deleted.",
              ),
          })
          .nullable(),
        tag: z.string().nullable(),
        bounceType: z.enum(["hard", "soft"]).nullable(),
      }),
    ),
    limit: z.number(),
    offset: z.number(),
  }),
) {}
export class GetSubscriberEmailQueryDto extends createZodDto(
  z.object({
    inlineImages: z
      .enum(["true", "false"])
      .optional()
      .describe(
        "Fetch eligible external images through the API and embed them as data URLs. Defaults to false. Image hosts can observe these requests.",
      ),
  }),
) {}
export class GetSubscriberEmailResponseDto extends createZodDto(
  z.object({
    publicId: z.string(),
    subject: z.string(),
    recipient: z
      .string()
      .nullable()
      .describe("Address used at send time, if recorded"),
    html: z
      .string()
      .describe(
        "Rendered HTML sent to the provider. Treat as untrusted content.",
      ),
    sentAt: z.iso.datetime(),
  }),
) {}
