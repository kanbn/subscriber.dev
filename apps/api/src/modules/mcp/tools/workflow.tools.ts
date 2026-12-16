import { Injectable } from "@nestjs/common";
import { Tool } from "@rekog/mcp-nest";
import { z } from "zod";

import { track } from "../../../posthog.js";
import {
  CreateBroadcastSchema,
  ListBroadcastsQuerySchema,
  UpdateBroadcastSchema,
} from "../../workflow/dto/broadcast.dto.js";
import { CreateWorkflowSchema } from "../../workflow/dto/create-workflow.dto.js";
import { ListRunsQuerySchema } from "../../workflow/dto/list-runs.dto.js";
import { ListWorkflowsQuerySchema } from "../../workflow/dto/list-workflows.dto.js";
import { TriggerWorkflowSchema } from "../../workflow/dto/trigger-workflow.dto.js";
import { UpdateWorkflowSchema } from "../../workflow/dto/update-workflow.dto.js";
import { WorkflowService } from "../../workflow/workflow.service.js";
import { requireEnvironment } from "../mcp-environment.util.js";
import { requireMcpDb, requireMcpUser } from "../mcp-user.util.js";

const broadcastRef = z.object({
  environmentId: z.string(),
  broadcastId: z.string(),
});
const draftInput = CreateBroadcastSchema.omit({
  send: true,
  allowOverPlan: true,
}).extend({ environmentId: z.string() });
const editInput = z.object({
  ...broadcastRef.shape,
  changes: UpdateBroadcastSchema,
});
const sendInput = broadcastRef.extend({
  allowOverPlan: z.boolean().optional(),
});
const listInput = ListBroadcastsQuerySchema.extend({
  environmentId: z.string(),
  q: z.string().optional(),
});
@Injectable()
export class WorkflowTools {
  constructor(private readonly workflowService: WorkflowService) {}

  @Tool({
    name: "trigger_workflow",
    description:
      "Start a run of the workflow identified by `key` for the matched subscriber, scheduling all of its steps. If no subscriber matches and `subscriber.email` is set, the subscriber is created first. Sends real email/webhooks.",
    parameters: TriggerWorkflowSchema.extend({
      environmentId: z.string(),
    }),
    annotations: { destructiveHint: true, openWorldHint: true },
  })
  async triggerWorkflow(
    args: z.infer<typeof TriggerWorkflowSchema> & { environmentId: string },
    _context: unknown,
    rawRequest: { user?: unknown; db?: unknown } | undefined,
  ) {
    const user = requireMcpUser(rawRequest);
    const db = requireMcpDb(rawRequest);
    const environment = await requireEnvironment(
      db,
      user.id,
      args.environmentId,
    );

    const result = await this.workflowService.triggerWorkflow(
      db,
      environment.id,
      {
        key: args.key,
        subscriber: args.subscriber,
        payload: args.payload,
        triggeredBy: user.id,
        createdVia: "mcp",
      },
    );
    track(
      "workflow_triggered",
      { via: "mcp", userId: user.id, workspaceId: environment.workspaceId },
      { triggered: result.triggered },
    );
    return result;
  }

  @Tool({
    name: "create_workflow",
    description:
      "Create a workflow definition: a named, ordered sequence of steps (email or webhook), each with a delay relative to the previous step. Optional `triggers` start it automatically on events from connected integrations, e.g. Stripe's trial_started, and `exitConditions` stop a person's active run on others.",
    parameters: CreateWorkflowSchema.extend({ environmentId: z.string() }),
  })
  async createWorkflow(
    args: z.infer<typeof CreateWorkflowSchema> & { environmentId: string },
    _context: unknown,
    rawRequest: { user?: unknown; db?: unknown } | undefined,
  ) {
    const user = requireMcpUser(rawRequest);
    const db = requireMcpDb(rawRequest);
    const environment = await requireEnvironment(
      db,
      user.id,
      args.environmentId,
    );

    const workflow = await this.workflowService.createWorkflow(
      db,
      environment,
      {
        key: args.key,
        name: args.name,
        description: args.description,
        type: args.type,
        status: args.status,
        channels: args.channels,
        steps: args.steps,
        triggers: args.triggers,
        exitConditions: args.exitConditions,
        createdBy: user.id,
      },
    );
    track(
      "workflow_created",
      { via: "mcp", userId: user.id, workspaceId: environment.workspaceId },
      { workflow_type: args.type, step_count: args.steps.length },
    );
    return workflow;
  }

  @Tool({
    name: "list_workflows",
    description: "List workflows in an environment.",
    parameters: ListWorkflowsQuerySchema.extend({ environmentId: z.string() }),
    annotations: { readOnlyHint: true },
  })
  async listWorkflows(
    args: z.infer<typeof ListWorkflowsQuerySchema> & { environmentId: string },
    _context: unknown,
    rawRequest: { user?: unknown; db?: unknown } | undefined,
  ) {
    const user = requireMcpUser(rawRequest);
    const db = requireMcpDb(rawRequest);
    const environment = await requireEnvironment(
      db,
      user.id,
      args.environmentId,
    );

    return this.workflowService.listWorkflows(db, environment, {
      limit: args.limit,
      offset: args.offset,
      type: args.type,
      q: args.q,
    });
  }

  @Tool({
    name: "list_environment_runs",
    description:
      "List all workflow trigger runs across every workflow in the environment, most recent first.",
    parameters: ListRunsQuerySchema.extend({ environmentId: z.string() }),
    annotations: { readOnlyHint: true },
  })
  async listEnvironmentRuns(
    args: z.infer<typeof ListRunsQuerySchema> & { environmentId: string },
    _context: unknown,
    rawRequest: { user?: unknown; db?: unknown } | undefined,
  ) {
    const user = requireMcpUser(rawRequest);
    const db = requireMcpDb(rawRequest);
    const environment = await requireEnvironment(
      db,
      user.id,
      args.environmentId,
    );

    return this.workflowService.listRunsForEnvironment(db, environment.id, {
      limit: args.limit,
      offset: args.offset,
    });
  }

  @Tool({
    name: "get_workflow",
    description: "Get a single workflow with its steps.",
    parameters: z.object({ environmentId: z.string(), workflowId: z.string() }),
    annotations: { readOnlyHint: true },
  })
  async getWorkflow(
    args: { environmentId: string; workflowId: string },
    _context: unknown,
    rawRequest: { user?: unknown; db?: unknown } | undefined,
  ) {
    const user = requireMcpUser(rawRequest);
    const db = requireMcpDb(rawRequest);
    const environment = await requireEnvironment(
      db,
      user.id,
      args.environmentId,
    );

    return this.workflowService.getWorkflow(db, environment, args.workflowId);
  }

  @Tool({
    name: "update_workflow",
    description:
      "Update workflow fields. If `steps` is provided, it replaces ALL existing steps; likewise for `triggers` and `exitConditions`.",
    parameters: UpdateWorkflowSchema.extend({
      environmentId: z.string(),
      workflowId: z.string(),
    }),
  })
  async updateWorkflow(
    args: z.infer<typeof UpdateWorkflowSchema> & {
      environmentId: string;
      workflowId: string;
    },
    _context: unknown,
    rawRequest: { user?: unknown; db?: unknown } | undefined,
  ) {
    const user = requireMcpUser(rawRequest);
    const db = requireMcpDb(rawRequest);
    const environment = await requireEnvironment(
      db,
      user.id,
      args.environmentId,
    );

    return this.workflowService.updateWorkflow(
      db,
      environment,
      args.workflowId,
      {
        key: args.key,
        name: args.name,
        description: args.description,
        status: args.status,
        draftRevision: args.draftRevision,
        channels: args.channels,
        steps: args.steps,
        triggers: args.triggers,
        exitConditions: args.exitConditions,
        updatedBy: user.id,
      },
    );
  }

  @Tool({
    name: "delete_workflow",
    description:
      "Soft-delete a workflow. Existing in-flight runs are unaffected.",
    parameters: z.object({ environmentId: z.string(), workflowId: z.string() }),
    annotations: { destructiveHint: true },
  })
  async deleteWorkflow(
    args: { environmentId: string; workflowId: string },
    _context: unknown,
    rawRequest: { user?: unknown; db?: unknown } | undefined,
  ) {
    const user = requireMcpUser(rawRequest);
    const db = requireMcpDb(rawRequest);
    const environment = await requireEnvironment(
      db,
      user.id,
      args.environmentId,
    );

    await this.workflowService.deleteWorkflow(
      db,
      environment.id,
      args.workflowId,
      user.id,
    );
    return { deleted: true };
  }

  @Tool({
    name: "list_workflow_runs",
    description: "List trigger runs for a single workflow, most recent first.",
    parameters: ListRunsQuerySchema.extend({
      environmentId: z.string(),
      workflowId: z.string(),
    }),
    annotations: { readOnlyHint: true },
  })
  async listWorkflowRuns(
    args: z.infer<typeof ListRunsQuerySchema> & {
      environmentId: string;
      workflowId: string;
    },
    _context: unknown,
    rawRequest: { user?: unknown; db?: unknown } | undefined,
  ) {
    const user = requireMcpUser(rawRequest);
    const db = requireMcpDb(rawRequest);
    const environment = await requireEnvironment(
      db,
      user.id,
      args.environmentId,
    );

    return this.workflowService.listRuns(db, environment.id, args.workflowId, {
      limit: args.limit,
      offset: args.offset,
    });
  }

  @Tool({
    name: "create_broadcast",
    description:
      "Create a draft email broadcast. Preview and confirm before sending.",
    parameters: draftInput,
    annotations: { destructiveHint: true, openWorldHint: true },
  })
  async createBroadcast(
    args: z.infer<typeof draftInput>,
    _context: unknown,
    rawRequest: { user?: unknown; db?: unknown } | undefined,
  ) {
    const user = requireMcpUser(rawRequest);
    const db = requireMcpDb(rawRequest);
    const environment = await requireEnvironment(
      db,
      user.id,
      args.environmentId,
    );
    const { environmentId: _, ...input } = args;
    return this.workflowService.createCampaign(db, environment.id, user.id, {
      ...input,
      send: false,
    });
  }
  @Tool({
    name: "update_broadcast",
    description: "Edit a draft broadcast.",
    parameters: editInput,
    annotations: { destructiveHint: true, openWorldHint: true },
  })
  async updateBroadcast(
    args: z.infer<typeof editInput>,
    _context: unknown,
    rawRequest: { user?: unknown; db?: unknown } | undefined,
  ) {
    const user = requireMcpUser(rawRequest);
    const db = requireMcpDb(rawRequest);
    const environment = await requireEnvironment(
      db,
      user.id,
      args.environmentId,
    );
    return this.workflowService.editCampaign(
      db,
      environment.id,
      args.broadcastId,
      user.id,
      args.changes,
    );
  }
  @Tool({
    name: "preview_broadcast",
    description: "Count matching recipients without sending.",
    parameters: broadcastRef,
    annotations: { readOnlyHint: true },
  })
  async previewBroadcast(
    args: z.infer<typeof broadcastRef>,
    _context: unknown,
    rawRequest: { user?: unknown; db?: unknown } | undefined,
  ) {
    const user = requireMcpUser(rawRequest);
    const db = requireMcpDb(rawRequest);
    const environment = await requireEnvironment(
      db,
      user.id,
      args.environmentId,
    );
    return this.workflowService.previewCampaign(
      db,
      environment.id,
      args.broadcastId,
    );
  }
  @Tool({
    name: "send_broadcast",
    description:
      "Send a draft and lock its contents. Confirm the audience and any plan upgrade with the user first.",
    parameters: sendInput,
    annotations: { destructiveHint: true, openWorldHint: true },
  })
  async sendBroadcast(
    args: z.infer<typeof sendInput>,
    _context: unknown,
    rawRequest: { user?: unknown; db?: unknown } | undefined,
  ) {
    const user = requireMcpUser(rawRequest);
    const db = requireMcpDb(rawRequest);
    const environment = await requireEnvironment(
      db,
      user.id,
      args.environmentId,
    );
    const result = await this.workflowService.sendCampaign(
      db,
      environment.id,
      args.broadcastId,
      { allowOverPlan: args.allowOverPlan },
    );
    track("broadcast_triggered", {
      via: "mcp",
      userId: user.id,
      workspaceId: environment.workspaceId,
    });
    return result;
  }
  @Tool({
    name: "list_broadcasts",
    description: "List broadcasts in this environment.",
    parameters: listInput,
    annotations: { readOnlyHint: true },
  })
  async listBroadcasts(
    args: z.infer<typeof listInput>,
    _context: unknown,
    rawRequest: { user?: unknown; db?: unknown } | undefined,
  ) {
    const user = requireMcpUser(rawRequest);
    const db = requireMcpDb(rawRequest);
    const environment = await requireEnvironment(
      db,
      user.id,
      args.environmentId,
    );
    return this.workflowService.listEnvironmentBroadcasts(db, environment.id, {
      limit: args.limit,
      offset: args.offset,
      q: args.q,
    });
  }
  @Tool({
    name: "get_broadcast",
    description: "Get broadcast content and delivery counts.",
    parameters: broadcastRef,
    annotations: { readOnlyHint: true },
  })
  async getBroadcast(
    args: z.infer<typeof broadcastRef>,
    _context: unknown,
    rawRequest: { user?: unknown; db?: unknown } | undefined,
  ) {
    const user = requireMcpUser(rawRequest);
    const db = requireMcpDb(rawRequest);
    const environment = await requireEnvironment(
      db,
      user.id,
      args.environmentId,
    );
    return this.workflowService.getCampaign(
      db,
      environment.id,
      args.broadcastId,
    );
  }
  @Tool({
    name: "delete_broadcast",
    description: "Soft delete a draft or finished broadcast.",
    parameters: broadcastRef,
    annotations: { destructiveHint: true, openWorldHint: true },
  })
  async deleteBroadcast(
    args: z.infer<typeof broadcastRef>,
    _context: unknown,
    rawRequest: { user?: unknown; db?: unknown } | undefined,
  ) {
    const user = requireMcpUser(rawRequest);
    const db = requireMcpDb(rawRequest);
    const environment = await requireEnvironment(
      db,
      user.id,
      args.environmentId,
    );
    await this.workflowService.deleteCampaign(
      db,
      environment.id,
      args.broadcastId,
      user.id,
    );
    return { deleted: true };
  }
  @Tool({
    name: "pause_broadcast",
    description: "Pause broadcast delivery.",
    parameters: broadcastRef,
    annotations: { destructiveHint: true, openWorldHint: true },
  })
  async pauseBroadcast(
    args: z.infer<typeof broadcastRef>,
    _context: unknown,
    rawRequest: { user?: unknown; db?: unknown } | undefined,
  ) {
    const user = requireMcpUser(rawRequest);
    const db = requireMcpDb(rawRequest);
    const environment = await requireEnvironment(
      db,
      user.id,
      args.environmentId,
    );
    return this.workflowService.pauseBroadcast(
      db,
      environment.id,
      args.broadcastId,
    );
  }
  @Tool({
    name: "resume_broadcast",
    description: "Resume broadcast delivery.",
    parameters: broadcastRef,
    annotations: { destructiveHint: true, openWorldHint: true },
  })
  async resumeBroadcast(
    args: z.infer<typeof broadcastRef>,
    _context: unknown,
    rawRequest: { user?: unknown; db?: unknown } | undefined,
  ) {
    const user = requireMcpUser(rawRequest);
    const db = requireMcpDb(rawRequest);
    const environment = await requireEnvironment(
      db,
      user.id,
      args.environmentId,
    );
    return this.workflowService.resumeBroadcast(
      db,
      environment.id,
      args.broadcastId,
    );
  }
  @Tool({
    name: "cancel_broadcast",
    description: "Cancel broadcast delivery.",
    parameters: broadcastRef,
    annotations: { destructiveHint: true, openWorldHint: true },
  })
  async cancelBroadcast(
    args: z.infer<typeof broadcastRef>,
    _context: unknown,
    rawRequest: { user?: unknown; db?: unknown } | undefined,
  ) {
    const user = requireMcpUser(rawRequest);
    const db = requireMcpDb(rawRequest);
    const environment = await requireEnvironment(
      db,
      user.id,
      args.environmentId,
    );
    return this.workflowService.cancelBroadcast(
      db,
      environment.id,
      args.broadcastId,
    );
  }
}
