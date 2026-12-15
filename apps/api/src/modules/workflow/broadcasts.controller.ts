import { Controller, Get, Param, Query, UseGuards } from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";

import type { EnvironmentForUser } from "@subscriber.dev/db/repository/subscriber.repo";
import { createDrizzleClient } from "@subscriber.dev/db/client";

import { CurrentEnvironment } from "../../common/decorators/current-environment.decorator.js";
import { RequiresScope } from "../../common/environmentKey.js";
import { AuthGuard } from "../../common/guards/auth.guard.js";
import { EnvironmentAccessGuard } from "../../common/guards/environment-access.guard.js";
import {
  BroadcastDetailResponseDto,
  ListEnvironmentBroadcastsQueryDto,
  ListEnvironmentBroadcastsResponseDto,
} from "./dto/broadcast.dto.js";
import { WorkflowService } from "./workflow.service.js";

@ApiTags("Broadcasts")
@ApiBearerAuth("bearer")
@Controller("broadcasts")
@UseGuards(AuthGuard, EnvironmentAccessGuard)
export class BroadcastsController {
  constructor(private readonly workflowService: WorkflowService) {}

  @Get()
  @RequiresScope("broadcasts:read")
  @ApiOperation({
    operationId: "listEnvironmentBroadcasts",
    summary: "List recent broadcasts across an environment",
  })
  @ApiQuery({
    name: "q",
    required: false,
    type: String,
    description: "Case-insensitive partial workflow name",
  })
  @ApiQuery({
    name: "workflowId",
    required: false,
    type: String,
    description: "Workflow public ID",
  })
  @ApiQuery({ name: "limit", required: false, type: Number })
  @ApiQuery({ name: "offset", required: false, type: Number })
  @ApiResponse({ status: 200, type: ListEnvironmentBroadcastsResponseDto })
  async listEnvironmentBroadcasts(
    @CurrentEnvironment() environment: EnvironmentForUser,
    @Query() query: ListEnvironmentBroadcastsQueryDto,
  ): Promise<ListEnvironmentBroadcastsResponseDto> {
    return this.workflowService.listEnvironmentBroadcasts(
      createDrizzleClient(),
      environment.id,
      query,
    );
  }

  @Get(":broadcastId")
  @RequiresScope("broadcasts:read")
  @ApiOperation({
    operationId: "getBroadcastById",
    summary: "Get a broadcast in the current environment",
  })
  @ApiResponse({ status: 200, type: BroadcastDetailResponseDto })
  @ApiResponse({
    status: 404,
    description: "Broadcast not found in this environment",
  })
  getBroadcastById(
    @CurrentEnvironment() environment: EnvironmentForUser,
    @Param("broadcastId") broadcastId: string,
  ): Promise<BroadcastDetailResponseDto> {
    return this.workflowService.getEnvironmentBroadcast(
      createDrizzleClient(),
      environment.id,
      broadcastId,
    );
  }
}
