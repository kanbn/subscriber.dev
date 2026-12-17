import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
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
import { track } from "../../posthog.js";
import {
  CreateWorkflowDto,
  WorkflowDetailResponseDto,
  WorkflowResponseDto,
} from "./dto/create-workflow.dto.js";
import {
  ListEnvironmentRunsQueryDto,
  ListEnvironmentRunsResponseDto,
  ListRunsQueryDto,
  ListRunsResponseDto,
} from "./dto/list-runs.dto.js";
import {
  ListWorkflowsQueryDto,
  ListWorkflowsResponseDto,
} from "./dto/list-workflows.dto.js";
import {
  TriggerWorkflowDto,
  TriggerWorkflowResponseDto,
} from "./dto/trigger-workflow.dto.js";
import { UpdateWorkflowDto } from "./dto/update-workflow.dto.js";
import { WorkflowService } from "./workflow.service.js";

@ApiTags("Workflows")
@ApiBearerAuth("bearer")
@Controller("workflows")
@UseGuards(AuthGuard, EnvironmentAccessGuard)
export class WorkflowController {
  constructor(private readonly workflowService: WorkflowService) {}

  @Post("trigger")
  @RequiresScope("workflows:trigger")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: "triggerWorkflow",
    summary: "Trigger a workflow",
    description:
      "Starts a run of the workflow identified by `key` for the matched subscriber, scheduling all of its steps. If no subscriber matches and `subscriber.email` is set, the subscriber is created first.",
  })
  @ApiResponse({ status: 200, type: TriggerWorkflowResponseDto })
  @ApiResponse({
    status: 404,
    description:
      "Environment or workflow not found, or no subscriber matched and no email was given",
  })
  async triggerWorkflow(
    @CurrentUser() user: User | null,
    @CurrentEnvironment() environment: EnvironmentForUser,
    @Body() input: TriggerWorkflowDto,
  ): Promise<TriggerWorkflowResponseDto> {
    const db = createDrizzleClient();

    const result = await this.workflowService.triggerWorkflow(
      db,
      environment.id,
      {
        key: input.key,
        subscriber: input.subscriber,
        payload: input.payload,
        triggeredBy: user?.id ?? null,
      },
    );
    track(
      "workflow_triggered",
      { via: "api", userId: user?.id, workspaceId: environment.workspaceId },
      { triggered: result.triggered },
    );
    return result;
  }

  @Post()
  @RequiresScope("workflows:write")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    operationId: "createWorkflow",
    summary: "Create a new workflow",
    description:
      "Creates a workflow definition: a named, ordered sequence of steps (email or webhook), each with a delay relative to the previous step. Optional `triggers` start it automatically on events from connected integrations, e.g. Stripe's trial_started, and `exitConditions` stop a person's active run on others.",
  })
  @ApiResponse({ status: 201, type: WorkflowResponseDto })
  @ApiResponse({ status: 404, description: "Environment not found" })
  async createWorkflow(
    @CurrentUser() user: User | null,
    @CurrentEnvironment() environment: EnvironmentForUser,
    @Body() input: CreateWorkflowDto,
  ) {
    const db = createDrizzleClient();

    const workflow = await this.workflowService.createWorkflow(
      db,
      environment,
      {
        key: input.key,
        name: input.name,
        description: input.description,
        type: input.type,
        status: input.status,
        channels: input.channels,
        steps: input.steps,
        triggers: input.triggers,
        exitConditions: input.exitConditions,
        createdBy: user?.id ?? null,
      },
    );
    track(
      "workflow_created",
      { via: "api", userId: user?.id, workspaceId: environment.workspaceId },
      { workflow_type: input.type, step_count: input.steps.length },
    );
    return workflow;
  }

  @Get()
  @RequiresScope("workflows:read")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: "listWorkflows",
    summary: "List workflows",
    description: "Returns a paginated list of workflows in the environment",
  })
  @ApiQuery({ name: "limit", required: false, type: Number })
  @ApiQuery({ name: "offset", required: false, type: Number })
  @ApiQuery({
    name: "type",
    required: false,
    enum: ["automation"],
  })
  @ApiResponse({ status: 200, type: ListWorkflowsResponseDto })
  @ApiResponse({ status: 404, description: "Environment not found" })
  async listWorkflows(
    @CurrentEnvironment() environment: EnvironmentForUser,
    @Query() query: ListWorkflowsQueryDto,
  ): Promise<ListWorkflowsResponseDto> {
    const db = createDrizzleClient();

    return this.workflowService.listWorkflows(db, environment, {
      limit: query.limit,
      offset: query.offset,
      type: query.type,
      q: query.q,
    });
  }

  @Get("runs")
  @RequiresScope("workflows:read")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: "listEnvironmentRuns",
    summary: "List all workflow runs",
    description:
      "Returns a paginated list of trigger runs across every workflow in the environment, most recent first",
  })
  @ApiQuery({
    name: "q",
    required: false,
    type: String,
    description: "Search workflow name or key, subscriber or run status",
  })
  @ApiQuery({ name: "limit", required: false, type: Number })
  @ApiQuery({ name: "offset", required: false, type: Number })
  @ApiQuery({
    name: "publicId",
    required: false,
    type: String,
    description: "Filter by exact run public ID",
  })
  @ApiResponse({ status: 200, type: ListEnvironmentRunsResponseDto })
  @ApiResponse({ status: 404, description: "Environment not found" })
  async listEnvironmentRuns(
    @CurrentEnvironment() environment: EnvironmentForUser,
    @Query() query: ListEnvironmentRunsQueryDto,
  ): Promise<ListEnvironmentRunsResponseDto> {
    const db = createDrizzleClient();

    return this.workflowService.listRunsForEnvironment(db, environment.id, {
      publicId: query.publicId,
      limit: query.limit,
      q: query.q,
      offset: query.offset,
    });
  }

  @Get(":workflowId")
  @RequiresScope("workflows:read")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: "getWorkflow",
    summary: "Get a workflow",
    description: "Returns a single workflow with its steps",
  })
  @ApiParam({ name: "workflowId", type: "string" })
  @ApiResponse({ status: 200, type: WorkflowDetailResponseDto })
  @ApiResponse({ status: 404, description: "Workflow not found" })
  async getWorkflow(
    @CurrentEnvironment() environment: EnvironmentForUser,
    @Param("workflowId") workflowId: string,
  ): Promise<WorkflowDetailResponseDto> {
    const db = createDrizzleClient();

    return this.workflowService.getWorkflow(db, environment, workflowId);
  }

  @Post(":workflowId/duplicate")
  @RequiresScope("workflows:write")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    operationId: "duplicateWorkflow",
    summary: "Duplicate a workflow",
    description:
      "Copies a draft as a draft and other workflows as paused, with a new key, preserving steps, sender settings, triggers and exit conditions. Run history is excluded and webhook URLs remain redacted.",
  })
  @ApiParam({ name: "workflowId", type: "string" })
  @ApiResponse({ status: 201, type: WorkflowResponseDto })
  @ApiResponse({ status: 404, description: "Workflow not found" })
  async duplicateWorkflow(
    @CurrentUser() user: User | null,
    @CurrentEnvironment() environment: EnvironmentForUser,
    @Param("workflowId") workflowId: string,
  ) {
    return this.workflowService.duplicateWorkflow(
      createDrizzleClient(),
      environment,
      workflowId,
      user?.id ?? null,
    );
  }

  @Patch(":workflowId")
  @RequiresScope("workflows:write")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: "updateWorkflow",
    summary: "Update a workflow",
    description:
      "Pass draftRevision for draft saves and activation. Activation requires complete steps. If `steps` is provided, it replaces ALL existing steps; likewise for `triggers` and `exitConditions`.",
  })
  @ApiParam({ name: "workflowId", type: "string" })
  @ApiResponse({ status: 200, type: WorkflowResponseDto })
  @ApiResponse({ status: 404, description: "Workflow not found" })
  @ApiResponse({
    status: 409,
    description: "Draft changed or workflow key is in use",
  })
  async updateWorkflow(
    @CurrentUser() user: User | null,
    @CurrentEnvironment() environment: EnvironmentForUser,
    @Param("workflowId") workflowId: string,
    @Body() input: UpdateWorkflowDto,
  ) {
    const db = createDrizzleClient();

    return this.workflowService.updateWorkflow(db, environment, workflowId, {
      key: input.key,
      name: input.name,
      description: input.description,
      status: input.status,
      draftRevision: input.draftRevision,
      channels: input.channels,
      steps: input.steps,
      triggers: input.triggers,
      exitConditions: input.exitConditions,
      updatedBy: user?.id ?? null,
    });
  }

  @Delete(":workflowId")
  @RequiresScope("workflows:write")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: "deleteWorkflow",
    summary: "Delete a workflow",
    description:
      "Soft-deletes a workflow. Existing in-flight runs are unaffected.",
  })
  @ApiParam({ name: "workflowId", type: "string" })
  @ApiResponse({ status: 204, description: "Workflow deleted" })
  @ApiResponse({ status: 404, description: "Workflow not found" })
  async deleteWorkflow(
    @CurrentUser() user: User | null,
    @CurrentEnvironment() environment: EnvironmentForUser,
    @Param("workflowId") workflowId: string,
  ): Promise<void> {
    const db = createDrizzleClient();

    await this.workflowService.deleteWorkflow(
      db,
      environment.id,
      workflowId,
      user?.id ?? null,
    );
  }

  @Get(":workflowId/runs")
  @RequiresScope("workflows:read")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: "listWorkflowRuns",
    summary: "List runs for a workflow",
    description:
      "Returns a paginated list of trigger runs for this workflow, most recent first",
  })
  @ApiParam({ name: "workflowId", type: "string" })
  @ApiQuery({
    name: "q",
    required: false,
    type: String,
    description: "Search workflow name or key, subscriber or run status",
  })
  @ApiQuery({ name: "limit", required: false, type: Number })
  @ApiQuery({ name: "offset", required: false, type: Number })
  @ApiResponse({ status: 200, type: ListRunsResponseDto })
  @ApiResponse({ status: 404, description: "Workflow not found" })
  async listWorkflowRuns(
    @CurrentEnvironment() environment: EnvironmentForUser,
    @Param("workflowId") workflowId: string,
    @Query() query: ListRunsQueryDto,
  ): Promise<ListRunsResponseDto> {
    const db = createDrizzleClient();

    return this.workflowService.listRuns(db, environment.id, workflowId, {
      limit: query.limit,
      q: query.q,
      offset: query.offset,
    });
  }
}
