import { Controller, Get, Query, UseGuards } from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";
import { createZodDto } from "nestjs-zod";
import { z } from "zod";

import type { EnvironmentForUser } from "@subscriber.dev/db/repository/subscriber.repo";
import { createDrizzleClient } from "@subscriber.dev/db/client";
import * as requestLogRepo from "@subscriber.dev/db/repository/requestLog.repo";

import { CurrentEnvironment } from "../../common/decorators/current-environment.decorator.js";
import { RequiresScope } from "../../common/environmentKey.js";
import { AuthGuard } from "../../common/guards/auth.guard.js";
import { EnvironmentAccessGuard } from "../../common/guards/environment-access.guard.js";

class ListRequestLogsQueryDto extends createZodDto(
  z.object({
    limit: z.coerce.number().int().min(1).max(100).default(25),
    q: z.string().trim().max(255).optional(),
    includeDashboard: z
      .enum(["true", "false"])
      .transform((v) => v === "true")
      .optional(),
    offset: z.coerce.number().int().min(0).default(0),
  }),
) {}
class ListRequestLogsResponseDto extends createZodDto(
  z.object({
    logs: z.array(
      z.object({
        publicId: z.string(),
        dashboard: z
          .boolean()
          .nullable()
          .describe("Null for requests logged before source tracking."),
        method: z.string(),
        endpoint: z.string(),
        status: z.number().int(),
        createdAt: z.iso.datetime(),
      }),
    ),
    limit: z.number(),
    offset: z.number(),
  }),
) {}

@ApiTags("Request logs")
@ApiBearerAuth("bearer")
@Controller("request-logs")
@UseGuards(AuthGuard, EnvironmentAccessGuard)
export class RequestLogsController {
  @Get()
  @RequiresScope("logs:read")
  @ApiOperation({
    operationId: "listRequestLogs",
    summary:
      "List completed API requests in the current environment, newest first",
  })
  @ApiQuery({
    name: "q",
    required: false,
    type: String,
    description: "Search by method, endpoint or status",
  })
  @ApiQuery({
    name: "includeDashboard",
    required: false,
    type: Boolean,
    description:
      "Include dashboard requests (default true). Older requests with unknown origin are always included.",
  })
  @ApiQuery({ name: "limit", required: false, type: Number })
  @ApiQuery({ name: "offset", required: false, type: Number })
  @ApiResponse({ status: 200, type: ListRequestLogsResponseDto })
  async list(
    @CurrentEnvironment() env: EnvironmentForUser,
    @Query() query: ListRequestLogsQueryDto,
  ): Promise<ListRequestLogsResponseDto> {
    const rows = await requestLogRepo.list(
      createDrizzleClient(),
      env.id,
      query.limit,
      query.offset,
      query,
    );
    return {
      limit: query.limit,
      offset: query.offset,
      logs: rows.map((row) => ({
        ...row,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }
}
