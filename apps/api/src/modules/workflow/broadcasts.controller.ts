import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";

import type { EnvironmentForUser } from "@subscriber.dev/db/repository/subscriber.repo";
import { createDrizzleClient } from "@subscriber.dev/db/client";

import type { User } from "../../common/interfaces/user.interface.js";
import { CurrentEnvironment } from "../../common/decorators/current-environment.decorator.js";
import { CurrentUser } from "../../common/decorators/current-user.decorator.js";
import { RequiresScope } from "../../common/environmentKey.js";
import { AuthGuard } from "../../common/guards/auth.guard.js";
import { EnvironmentAccessGuard } from "../../common/guards/environment-access.guard.js";
import {
  BroadcastRecipientsResponseDto,
  BroadcastResponseDto,
  BroadcastSummaryDto,
  CreateBroadcastDto,
  ListBroadcastRecipientsDto,
  ListEnvironmentBroadcastsQueryDto,
  ListEnvironmentBroadcastsResponseDto,
  PreviewBroadcastAudienceDto,
  PreviewBroadcastResponseDto,
  PreviewDraftResponseDto,
  SendBroadcastDto,
  UpdateBroadcastDto,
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
    operationId: "listBroadcasts",
    summary: "List recent broadcasts across an environment",
  })
  @ApiQuery({
    name: "q",
    required: false,
    type: String,
    description: "Case-insensitive partial broadcast name",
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
    operationId: "getBroadcast",
    summary: "Get a broadcast in the current environment",
  })
  @ApiResponse({ status: 200, type: BroadcastResponseDto })
  @ApiResponse({
    status: 404,
    description: "Broadcast not found in this environment",
  })
  getBroadcastById(
    @CurrentEnvironment() environment: EnvironmentForUser,
    @Param("broadcastId") broadcastId: string,
  ): Promise<BroadcastResponseDto> {
    return this.workflowService.getCampaign(
      createDrizzleClient(),
      environment.id,
      broadcastId,
    );
  }

  @Post()
  @RequiresScope("broadcasts:write")
  @ApiOperation({
    operationId: "createBroadcast",
    summary: "Create an email broadcast draft or send immediately",
  })
  @ApiResponse({ status: 201, type: BroadcastResponseDto })
  @ApiResponse({
    status: 409,
    description: "Duplicate key or plan limit exceeded",
  })
  create(
    @CurrentEnvironment() environment: EnvironmentForUser,
    @CurrentUser() user: User | null,
    @Body() input: CreateBroadcastDto,
  ) {
    return this.workflowService.createCampaign(
      createDrizzleClient(),
      environment.id,
      user?.id ?? null,
      input,
    );
  }

  @Patch(":broadcastId")
  @RequiresScope("broadcasts:write")
  @ApiOperation({
    operationId: "updateBroadcast",
    summary: "Edit a broadcast draft",
  })
  @ApiResponse({ status: 200, type: BroadcastResponseDto })
  @ApiResponse({
    status: 409,
    description: "Broadcast is locked or has changed",
  })
  @ApiResponse({ status: 404, description: "Broadcast not found" })
  update(
    @CurrentEnvironment() environment: EnvironmentForUser,
    @CurrentUser() user: User | null,
    @Param("broadcastId") id: string,
    @Body() input: UpdateBroadcastDto,
  ) {
    return this.workflowService.editCampaign(
      createDrizzleClient(),
      environment.id,
      id,
      user?.id ?? null,
      input,
    );
  }

  @Delete(":broadcastId")
  @HttpCode(204)
  @RequiresScope("broadcasts:write")
  @ApiOperation({
    operationId: "deleteBroadcast",
    summary: "Soft delete a draft or finished broadcast",
  })
  @ApiResponse({ status: 204 })
  @ApiResponse({
    status: 409,
    description: "Broadcast has outstanding work or has changed",
  })
  @ApiResponse({ status: 404, description: "Broadcast not found" })
  delete(
    @CurrentEnvironment() environment: EnvironmentForUser,
    @CurrentUser() user: User | null,
    @Param("broadcastId") id: string,
  ) {
    return this.workflowService.deleteCampaign(
      createDrizzleClient(),
      environment.id,
      id,
      user?.id ?? null,
    );
  }

  @Post("preview")
  @HttpCode(200)
  @RequiresScope("broadcasts:read")
  @ApiOperation({
    operationId: "previewBroadcastAudience",
    summary:
      "Count subscribers matching an audience without saving a broadcast",
  })
  @ApiResponse({ status: 200, type: PreviewBroadcastResponseDto })
  previewAudience(
    @CurrentEnvironment() environment: EnvironmentForUser,
    @Body() input: PreviewBroadcastAudienceDto,
  ) {
    return this.workflowService.previewBroadcastAudience(
      createDrizzleClient(),
      environment.id,
      input.audience,
    );
  }

  @Post("preview/recipients")
  @HttpCode(200)
  @RequiresScope("subscribers:read")
  @ApiOperation({
    operationId: "listBroadcastRecipients",
    summary: "List subscribers matching a broadcast audience before sending",
  })
  @ApiResponse({ status: 200, type: BroadcastRecipientsResponseDto })
  listRecipients(
    @CurrentEnvironment() environment: EnvironmentForUser,
    @Body() input: ListBroadcastRecipientsDto,
  ): Promise<BroadcastRecipientsResponseDto> {
    return this.workflowService.listBroadcastRecipients(
      createDrizzleClient(),
      environment.id,
      input.audience,
      input.limit,
      input.offset,
      input.q,
    );
  }

  @Post(":broadcastId/preview")
  @HttpCode(200)
  @RequiresScope("broadcasts:read")
  @ApiOperation({
    operationId: "previewBroadcast",
    summary: "Preview the draft audience and any required plan change",
  })
  @ApiResponse({ status: 200, type: PreviewDraftResponseDto })
  @ApiResponse({ status: 409, description: "Only drafts can be previewed" })
  @ApiResponse({ status: 404, description: "Broadcast not found" })
  preview(
    @CurrentEnvironment() environment: EnvironmentForUser,
    @Param("broadcastId") id: string,
  ) {
    return this.workflowService.previewCampaign(
      createDrizzleClient(),
      environment.id,
      id,
    );
  }

  @Post(":broadcastId/send")
  @HttpCode(200)
  @RequiresScope("broadcasts:write")
  @ApiOperation({
    operationId: "sendBroadcast",
    summary: "Lock the draft and queue delivery",
  })
  @ApiResponse({ status: 200, type: BroadcastResponseDto })
  @ApiResponse({
    status: 409,
    description: "Broadcast is locked or has changed",
  })
  @ApiResponse({ status: 404, description: "Broadcast not found" })
  send(
    @CurrentEnvironment() environment: EnvironmentForUser,
    @Param("broadcastId") id: string,
    @Body() input: SendBroadcastDto = {},
  ) {
    return this.workflowService.sendCampaign(
      createDrizzleClient(),
      environment.id,
      id,
      input,
    );
  }

  @Post(":broadcastId/pause")
  @HttpCode(200)
  @RequiresScope("broadcasts:write")
  @ApiOperation({ operationId: "pauseBroadcast", summary: "Pause a broadcast" })
  @ApiResponse({ status: 200, type: BroadcastSummaryDto })
  @ApiResponse({ status: 409, description: "Invalid broadcast state" })
  @ApiResponse({ status: 404, description: "Broadcast not found" })
  pause(
    @CurrentEnvironment() environment: EnvironmentForUser,
    @Param("broadcastId") id: string,
  ) {
    return this.workflowService.pauseBroadcast(
      createDrizzleClient(),
      environment.id,
      id,
    );
  }

  @Post(":broadcastId/resume")
  @HttpCode(200)
  @RequiresScope("broadcasts:write")
  @ApiOperation({
    operationId: "resumeBroadcast",
    summary: "Resume a broadcast",
  })
  @ApiResponse({ status: 200, type: BroadcastSummaryDto })
  @ApiResponse({ status: 409, description: "Invalid broadcast state" })
  @ApiResponse({ status: 404, description: "Broadcast not found" })
  resume(
    @CurrentEnvironment() environment: EnvironmentForUser,
    @Param("broadcastId") id: string,
  ) {
    return this.workflowService.resumeBroadcast(
      createDrizzleClient(),
      environment.id,
      id,
    );
  }

  @Post(":broadcastId/cancel")
  @HttpCode(200)
  @RequiresScope("broadcasts:write")
  @ApiOperation({
    operationId: "cancelBroadcast",
    summary: "Cancel a broadcast",
  })
  @ApiResponse({ status: 200, type: BroadcastSummaryDto })
  @ApiResponse({ status: 409, description: "Invalid broadcast state" })
  @ApiResponse({ status: 404, description: "Broadcast not found" })
  cancel(
    @CurrentEnvironment() environment: EnvironmentForUser,
    @Param("broadcastId") id: string,
  ) {
    return this.workflowService.cancelBroadcast(
      createDrizzleClient(),
      environment.id,
      id,
    );
  }
}
