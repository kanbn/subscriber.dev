import { createZodDto } from "nestjs-zod";
import { z } from "zod";

import { WorkflowSchema } from "./create-workflow.dto.js";

export const ListWorkflowsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
  q: z.string().trim().optional().describe("Search workflows by name or key"),
  type: z.literal("automation").optional(),
});

export const ListWorkflowsResponseSchema = z.object({
  workflows: z.array(
    WorkflowSchema.extend({ lastTriggeredAt: z.iso.datetime().nullable() }),
  ),
  limit: z.number(),
  offset: z.number(),
});

export class ListWorkflowsQueryDto extends createZodDto(
  ListWorkflowsQuerySchema,
) {}
export class ListWorkflowsResponseDto extends createZodDto(
  ListWorkflowsResponseSchema,
) {}
