import { createZodDto } from "nestjs-zod";
import { z } from "zod";

import { SubscriberSchema } from "./create-subscriber.dto.js";

export const ListSubscribersQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
  publicId: z.string().min(1).max(255).optional(),
  email: z.string().email().optional(),
  externalId: z.string().optional(),
  q: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Case-insensitive partial match across email, phone, externalId, firstName, lastName, and name",
    ),
  listId: z.string().min(1).optional(),
  listStatus: z.enum(["subscribed", "unsubscribed"]).optional(),
  emailOptedIn: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
});

export const ListSubscribersResponseSchema = z.object({
  subscribers: z.array(SubscriberSchema.omit({ unsubscribeUrl: true })),
  limit: z.number(),
  offset: z.number(),
});

export class ListSubscribersQueryDto extends createZodDto(
  ListSubscribersQuerySchema,
) {}
export class ListSubscribersResponseDto extends createZodDto(
  ListSubscribersResponseSchema,
) {}
