import { isDeepStrictEqual } from "node:util";
import type { z } from "zod";
import { InjectQueue } from "@nestjs/bullmq";
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { Queue } from "bullmq";

import type { dbClient } from "@subscriber.dev/db/client";
import type { WorkflowTriggerInput } from "@subscriber.dev/db/repository/workflow.repo";
import type { RunScope } from "@subscriber.dev/db/repository/workflowRun.repo";
import type {
  WorkflowBroadcastStatus,
  WorkflowChannels,
} from "@subscriber.dev/db/schema";
import * as environmentIntegrationsRepo from "@subscriber.dev/db/repository/environmentIntegrations.repo";
import { topics } from "@subscriber.dev/db/repository/list.repo";
import { CapacityExceeded } from "@subscriber.dev/db/repository/managedSending.repo";
import * as subscriberRepo from "@subscriber.dev/db/repository/subscriber.repo";
import * as workflowRepo from "@subscriber.dev/db/repository/workflow.repo";
import * as workflowBroadcastRepo from "@subscriber.dev/db/repository/workflowBroadcast.repo";
import * as workflowRunRepo from "@subscriber.dev/db/repository/workflowRun.repo";
import { generateUID, hasEmailBody } from "@subscriber.dev/shared/utils";

import type { AudienceCondition } from "./audienceQuery.js";
import type {
  CreateBroadcastDto,
  SendBroadcastDto,
  UpdateBroadcastDto,
} from "./dto/broadcast.dto.js";
import type {
  BounceEventJobData,
  BroadcastDispatchJobData,
  BroadcastResumeJobData,
} from "./workflow.constants.js";
import { isUniqueViolation } from "../../common/isUniqueViolation.js";
import { BillingService } from "../billing/billing.service.js";
import { isSourceReady, isTriggerEvent } from "../inbound/inboundSource.js";
import { listEvents } from "../inbound/listEvents.js";
import { INBOUND_SOURCES } from "../inbound/sources/index.js";
import {
  audienceList,
  buildAudienceCondition,
  countAudienceSubscribers,
  resolveAudienceSubscriberIds,
} from "./audienceQuery.js";
import {
  createRunForSubscriber,
  queueRunSteps,
} from "./createRunForSubscriber.js";
import { WorkflowStepSchema } from "./dto/create-workflow.dto.js";
import {
  BOUNCE_EVENT_JOB_NAME,
  BOUNCE_EVENTS_QUEUE_NAME,
  BROADCAST_DISPATCH_JOB_NAME,
  BROADCAST_DISPATCH_QUEUE_NAME,
  BROADCAST_RESUME_JOB_NAME,
  BROADCAST_RESUME_QUEUE_NAME,
  WORKFLOW_QUEUE_NAME,
} from "./workflow.constants.js";

type WorkflowStepInput = z.infer<typeof WorkflowStepSchema>;

const HOUR_MS = 60 * 60 * 1000;

type WorkflowChannelsUpdate = {
  [Channel in keyof WorkflowChannels]?: WorkflowChannels[Channel] | null;
};

export function mergeChannels(
  existing: WorkflowChannels | null,
  update: WorkflowChannelsUpdate,
): WorkflowChannels {
  const merged: Record<string, unknown> = { ...existing };
  for (const [channel, settings] of Object.entries(update)) {
    if (settings === null) delete merged[channel];
    else if (settings !== undefined) merged[channel] = settings;
  }
  return merged as WorkflowChannels;
}

function inboundSource(name: string) {
  return Object.hasOwn(INBOUND_SOURCES, name)
    ? INBOUND_SOURCES[name]
    : undefined;
}

interface EnvironmentRef {
  id: number;
  publicId: string;
}

function editUrl(environmentPublicId: string, workflowPublicId: string) {
  const baseUrl = (
    process.env.NEXT_PUBLIC_BASE_URL ?? "https://subscriber.dev"
  ).replace(/\/$/, "");
  return `${baseUrl}/editor/${environmentPublicId}/${workflowPublicId}`;
}

interface CreateWorkflowData {
  status?: "active" | "paused" | "draft";
  key?: string;
  name: string;
  description?: string;
  type: "automation" | "broadcast";
  channels?: WorkflowChannels;
  steps: WorkflowStepInput[];
  triggers?: WorkflowTriggerInput[];
  exitConditions?: WorkflowTriggerInput[];
  createdBy: number | null;
}

interface UpdateWorkflowData {
  draftRevision?: number;
  key?: string;
  name?: string;
  description?: string | null;
  status?: "active" | "paused";
  channels?: WorkflowChannelsUpdate;
  steps?: WorkflowStepInput[];
  triggers?: WorkflowTriggerInput[];
  exitConditions?: WorkflowTriggerInput[];
  updatedBy: number | null;
}

interface TriggerWorkflowData {
  listEvent?: {
    workflowId: number;
    listId: string;
    revision: string;
    subscribed: boolean;
  };
  key: string;
  subscriber: {
    publicId?: string;
    externalId?: string;
    email?: string;
    firstName?: string;
    lastName?: string;
    name?: string;
  };
  payload?: Record<string, unknown>;
  triggeredBy: number | null;
  createdVia?: string;
  idempotencyKey?: string;
}

interface WorkflowTriggerRow {
  action: "start" | "exit";
  source: string;
  event: string;
}

interface WorkflowStepRow {
  publicId: string;
  stepOrder: number;
  type: string;
  delayMs: number;
  config: Record<string, unknown>;
}

const redactWebhookUrl = (url: string) => {
  if (!url) return "";
  try {
    return `${new URL(url).origin}/***${url.slice(-4)}`;
  } catch {
    return "***";
  }
};

function runStepSummary(
  s: Awaited<
    ReturnType<typeof workflowRunRepo.listRunsForWorkflow>
  >[number]["steps"][number],
  subscriberAvailable: boolean,
) {
  return {
    ...(subscriberAvailable &&
    s.type === "email" &&
    s.sentEmail &&
    s.sentAt &&
    (s.status === "sent" || s.status === "bounced")
      ? { emailPublicId: s.publicId }
      : {}),

    ...(s.type === "email" && typeof s.configSnapshot.subject === "string"
      ? { subject: s.configSnapshot.subject }
      : {}),
    stepOrder: s.stepOrder,
    type: s.type,
    status: s.status,
    scheduledAt: s.scheduledAt.toISOString(),
    sentAt: s.sentAt?.toISOString() ?? null,
    updatedAt: s.updatedAt.toISOString(),
    errorMessage: s.errorMessage,
    bounceType: s.bounceType,
  };
}

// A redacted suffix alone is ambiguous for endpoints such as /a/hook and /b/hook.
// Disambiguate within this definition without exposing any more of the secret.
function webhookAliases(steps: WorkflowStepRow[]) {
  const aliases = new Map<string, string>();
  const seen = new Set<string>();
  const collisions = new Set<string>();
  for (const step of steps) {
    const url = step.config.url;
    if (typeof url !== "string" || !url) continue;
    const alias = redactWebhookUrl(url);
    if (seen.has(alias)) collisions.add(alias);
    seen.add(alias);
    aliases.set(step.publicId, alias);
  }
  for (const [id, alias] of aliases) {
    if (collisions.has(alias)) aliases.set(id, alias + "#" + id);
  }
  return aliases;
}

function workflowChanged() {
  return new ConflictException({
    statusCode: 409,
    code: "WORKFLOW_CHANGED",
    message: "Workflow changed. Reload before editing.",
  });
}

function groupByWorkflow<T extends { workflowId: number }>(rows: T[]) {
  const grouped = new Map<number, T[]>();
  for (const row of rows) {
    const group = grouped.get(row.workflowId);
    if (group) group.push(row);
    else grouped.set(row.workflowId, [row]);
  }
  return grouped;
}

@Injectable()
export class WorkflowService {
  constructor(
    @InjectQueue(WORKFLOW_QUEUE_NAME) private readonly queue: Queue,
    @InjectQueue(BROADCAST_DISPATCH_QUEUE_NAME)
    private readonly broadcastDispatchQueue: Queue,
    @InjectQueue(BOUNCE_EVENTS_QUEUE_NAME)
    private readonly bounceEventsQueue: Queue,
    @InjectQueue(BROADCAST_RESUME_QUEUE_NAME)
    private readonly broadcastResumeQueue: Queue,
    private readonly billing: BillingService,
  ) {}

  private async listLabels(
    db: dbClient,
    env: number,
    triggers: WorkflowTriggerRow[],
  ) {
    if (!triggers.some((t) => t.source === "lists"))
      return new Map<string, string>();
    return new Map(
      listEvents(await topics(db, env)).map((e) => [e.name, e.label]),
    );
  }

  private toWorkflowDto(
    workflow: {
      publicId: string;
      key: string;
      name: string;
      description: string | null;
      status: "active" | "paused" | "draft";
      draftRevision: number;
      type: "automation" | "broadcast";
      channels: WorkflowChannels | null;
      createdAt: Date;
      updatedAt: Date;
    },
    steps: WorkflowStepRow[],
    triggers: WorkflowTriggerRow[],
    connectedSources: Set<string>,
    environmentPublicId: string,
    labels: Map<string, string>,
  ) {
    const aliases = webhookAliases(steps);
    return {
      publicId: workflow.publicId,
      key: workflow.key,
      name: workflow.name,
      description: workflow.description,
      status: workflow.status,
      ...(workflow.status === "draft"
        ? { draftRevision: workflow.draftRevision }
        : {}),
      type: workflow.type,
      channels: workflow.channels ?? {},
      steps: steps.map((s) => ({
        ...s.config,
        ...(typeof s.config.url === "string"
          ? { url: aliases.get(s.publicId) ?? "" }
          : {}),
        publicId: s.publicId,
        stepOrder: s.stepOrder,
        type: s.type,
        delayMs: s.delayMs,
      })),
      triggers: this.toTriggerDtos(triggers, "start", connectedSources, labels),
      exitConditions: this.toTriggerDtos(triggers, "exit", connectedSources),
      createdAt: workflow.createdAt.toISOString(),
      updatedAt: workflow.updatedAt.toISOString(),
      ...(steps.some((step) => step.type === "email")
        ? { editUrl: editUrl(environmentPublicId, workflow.publicId) }
        : {}),
    };
  }

  private toBroadcastSummary(broadcast: {
    publicId: string;
    status: WorkflowBroadcastStatus;
    matchedCount: number | null;
    sendOverMs: number | null;
    createdAt: Date;
  }) {
    return {
      publicId: broadcast.publicId,
      status: broadcast.status,
      matchedCount: broadcast.matchedCount,
      sendOverHours:
        broadcast.sendOverMs === null ? null : broadcast.sendOverMs / HOUR_MS,
      createdAt: broadcast.createdAt.toISOString(),
    };
  }

  private async campaignRow(db: dbClient, environmentId: number, id: string) {
    const row = await workflowBroadcastRepo.getCampaign(db, environmentId, id);
    if (!row) throw new NotFoundException("Broadcast not found");
    return row;
  }

  private async draft(db: dbClient, environmentId: number, id: string) {
    const row = await this.campaignRow(db, environmentId, id);
    if (row.broadcast.status !== "draft")
      throw new ConflictException("Only drafts can be changed or sent");
    return row;
  }

  private campaignFields(
    row: NonNullable<
      Awaited<ReturnType<typeof workflowBroadcastRepo.getCampaign>>
    >,
  ) {
    // Older broadcasts shared mutable workflows. Their original email cannot be inferred.
    const config =
      row.broadcast.revision > 0 && row.stepType === "email"
        ? row.config
        : null;
    return {
      name: row.name,
      audience: row.broadcast.audienceQuery as AudienceCondition,
      subject: typeof config?.subject === "string" ? config.subject : null,
      body: typeof config?.body === "string" ? config.body : null,
      layout: config
        ? config.layout === "none"
          ? ("none" as const)
          : ("default" as const)
        : null,
      previewText:
        typeof config?.previewText === "string" ? config.previewText : null,
      fromName: config ? (row.channels?.email?.fromName ?? null) : null,
      replyTo: config ? (row.channels?.email?.replyTo ?? null) : null,
    };
  }

  async getCampaign(db: dbClient, environmentId: number, id: string) {
    const row = await this.campaignRow(db, environmentId, id);
    return {
      ...(await this.broadcastDetail(db, row.broadcast)),
      revision: row.broadcast.revision,
      updatedAt: row.broadcast.updatedAt.toISOString(),
      ...this.campaignFields(row),
    };
  }

  private campaignContent(input: CreateBroadcastDto) {
    return {
      name: input.name,
      audience: input.audience as Record<string, unknown>,
      sendOverMs: input.sendOverHours
        ? Math.round(input.sendOverHours * HOUR_MS)
        : null,
      email: {
        subject: input.subject,
        body: input.body,
        layout: input.layout ?? "default",
        ...(audienceList(input.audience)
          ? { listId: audienceList(input.audience) }
          : {}),
        previewText: input.previewText,
      },
      fromName: input.fromName,
      replyTo: input.replyTo,
    };
  }

  private async recipients(
    db: dbClient,
    environmentId: number,
    audience: AudienceCondition,
    expected: SendBroadcastDto = {},
  ) {
    const ids = await resolveAudienceSubscriberIds(db, environmentId, audience);
    if (
      expected.expectedMatchedCount !== undefined &&
      ids.length !== expected.expectedMatchedCount
    )
      throw new ConflictException(
        "The audience count changed. Review the broadcast again.",
      );
    await this.billing.checkBroadcast(
      db,
      environmentId,
      ids.length,
      expected.allowOverPlan ?? false,
      expected.expectedPlanChange,
    );
    return ids;
  }

  async createCampaign(
    db: dbClient,
    environmentId: number,
    userId: number | null,
    input: CreateBroadcastDto,
  ) {
    if (input.send) this.requireSendableContent(input);
    const ids = input.send
      ? await this.recipients(db, environmentId, input.audience, {
          allowOverPlan: input.allowOverPlan,
        })
      : undefined;
    const content = this.campaignContent(input);
    let row;
    try {
      row = await workflowBroadcastRepo.createCampaign(
        db,
        environmentId,
        userId,
        content,
        ids,
        input.idempotencyKey,
      );
    } catch (error) {
      if (error instanceof CapacityExceeded)
        throw new ConflictException(
          "Managed sending capacity changed. Review the audience.",
        );
      if (!input.idempotencyKey || !isUniqueViolation(error)) throw error;
      // Only an exact retry of the original draft can replay a lost response.
      if (!input.send) {
        const initial = await workflowBroadcastRepo.findInitialDraft(
          db,
          environmentId,
          userId,
          input.idempotencyKey,
        );
        if (initial) {
          const draft = await this.getCampaign(
            db,
            environmentId,
            initial.publicId,
          );
          if (
            draft.status === "draft" &&
            draft.revision === 1 &&
            draft.name === input.name &&
            draft.subject === input.subject &&
            draft.body === input.body &&
            draft.layout === (input.layout ?? "default") &&
            draft.previewText === (input.previewText ?? null) &&
            draft.fromName === (input.fromName ?? null) &&
            draft.replyTo === (input.replyTo ?? null) &&
            draft.sendOverHours ===
              (content.sendOverMs === null
                ? null
                : content.sendOverMs / HOUR_MS) &&
            isDeepStrictEqual(draft.audience, input.audience)
          )
            return draft;
        }
      }
      throw new ConflictException("Broadcast idempotency key already used");
    }
    if (ids) await this.dispatchCampaign(db, row.id);
    return this.getCampaign(db, environmentId, row.publicId);
  }

  async editCampaign(
    db: dbClient,
    environmentId: number,
    id: string,
    userId: number | null,
    patch: UpdateBroadcastDto,
  ) {
    const row = await this.draft(db, environmentId, id);
    if (
      patch.expectedRevision !== undefined &&
      patch.expectedRevision !== row.broadcast.revision
    )
      throw new ConflictException("Draft changed. Reload before editing.");
    const merged = { ...this.campaignFields(row), ...patch };
    if (merged.subject === null || merged.body === null)
      throw new BadRequestException("Subject and body are required");
    const content = this.campaignContent({
      ...merged,
      send: false,
      subject: merged.subject,
      body: merged.body,
      layout: merged.layout ?? "default",
      previewText: merged.previewText ?? undefined,
      fromName: merged.fromName ?? undefined,
      replyTo: merged.replyTo ?? undefined,
      sendOverHours: patch.sendOverHours,
    });
    if (patch.sendOverHours === undefined)
      content.sendOverMs = row.broadcast.sendOverMs;
    if (
      !(await workflowBroadcastRepo.editDraft(
        db,
        row.broadcast,
        content,
        userId,
      ))
    )
      throw new ConflictException("Draft changed. Reload before editing.");
    const saved = await this.getCampaign(db, environmentId, id);
    if (
      saved.revision !== row.broadcast.revision + 1 ||
      saved.status !== "draft"
    )
      throw new ConflictException("Draft changed. Reload before editing.");
    return saved;
  }

  async previewBroadcastAudience(
    db: dbClient,
    environmentId: number,
    audience: AudienceCondition,
  ) {
    return {
      matchedCount: await countAudienceSubscribers(db, environmentId, audience),
    };
  }

  async listBroadcastRecipients(
    db: dbClient,
    environmentId: number,
    audience: AudienceCondition,
    limit: number,
    offset: number,
    q?: string,
  ) {
    const rows = await subscriberRepo.listAudienceRecipients(
      db,
      environmentId,
      buildAudienceCondition(db, environmentId, audience),
      limit + 1,
      offset,
      q,
    );
    return { recipients: rows.slice(0, limit), hasMore: rows.length > limit };
  }

  private requireSendableContent({
    subject,
    body,
  }: {
    subject: string | null;
    body: string | null;
  }) {
    if (!subject?.trim() || !hasEmailBody(body))
      throw new BadRequestException(
        "Subject and body are required to send a broadcast",
      );
  }

  async previewCampaign(db: dbClient, environmentId: number, id: string) {
    const { broadcast } = await this.draft(db, environmentId, id);
    const { matchedCount } = await this.previewBroadcastAudience(
      db,
      environmentId,
      broadcast.audienceQuery as AudienceCondition,
    );
    return {
      matchedCount,
      revision: broadcast.revision,
      ...(await this.billing.broadcastPreflight(
        db,
        environmentId,
        matchedCount,
      )),
    };
  }

  async sendCampaign(
    db: dbClient,
    environmentId: number,
    id: string,
    expected: SendBroadcastDto = {},
  ) {
    const row = await this.draft(db, environmentId, id);
    if (
      expected.expectedRevision !== undefined &&
      expected.expectedRevision !== row.broadcast.revision
    )
      throw new ConflictException("Draft changed. Reload before sending.");
    this.requireSendableContent(this.campaignFields(row));
    const { broadcast } = row;
    const ids = await this.recipients(
      db,
      environmentId,
      broadcast.audienceQuery as AudienceCondition,
      expected,
    );
    if (
      !(await workflowBroadcastRepo
        .sendDraft(db, broadcast, ids)
        .catch((error: unknown) => {
          if (error instanceof CapacityExceeded)
            throw new ConflictException(
              "Managed sending capacity changed. Review the audience.",
            );
          throw error;
        }))
    )
      throw new ConflictException("Draft changed. Reload before sending.");
    await this.dispatchCampaign(db, broadcast.id);
    return this.getCampaign(db, environmentId, id);
  }

  async dispatchCampaign(db: dbClient, id: number) {
    try {
      await this.enqueueDispatch(id, `broadcast-dispatch-${id}`);
      await workflowBroadcastRepo.recordEnqueued(db, id);
    } catch {
      Logger.warn(
        `Broadcast ${id} awaits dispatch recovery`,
        WorkflowService.name,
      );
    }
  }

  async deleteCampaign(
    db: dbClient,
    environmentId: number,
    id: string,
    userId: number | null,
  ) {
    const { broadcast } = await this.campaignRow(db, environmentId, id);
    if (!(await workflowBroadcastRepo.deleteCampaign(db, broadcast, userId)))
      throw new ConflictException(
        "Broadcast has changed or is still active. Cancel outstanding delivery before deleting.",
      );
  }

  private async requireBroadcast(
    db: dbClient,
    environmentId: number,
    broadcastPublicId: string,
  ) {
    const row = await workflowBroadcastRepo.getEnvironmentBroadcastByPublicId(
      db,
      environmentId,
      broadcastPublicId,
    );
    if (!row) throw new NotFoundException("Broadcast not found");
    return row;
  }

  private async isBroadcastFinished(
    db: dbClient,
    broadcast: {
      id: number;
      matchedCount: number | null;
      setupFailedCount?: number;
    },
  ) {
    if (broadcast.matchedCount === null) return false;
    const [counts, runCount] = await Promise.all([
      workflowBroadcastRepo.getBroadcastStepCounts(db, broadcast.id),
      workflowBroadcastRepo.countRunsForBroadcast(db, broadcast.id),
    ]);
    return (
      runCount + (broadcast.setupFailedCount ?? 0) >= broadcast.matchedCount &&
      counts.pending === 0
    );
  }

  private async assertBroadcastNotFinished(
    db: dbClient,
    broadcast: {
      id: number;
      matchedCount: number | null;
      setupFailedCount?: number;
    },
  ) {
    if (await this.isBroadcastFinished(db, broadcast)) {
      throw new ConflictException("Broadcast has already finished sending");
    }
  }

  private async withCompletedStatus(
    db: dbClient,
    broadcast: Parameters<WorkflowService["toBroadcastSummary"]>[0] & {
      id: number;
    },
  ) {
    const completed =
      broadcast.status === "queued" &&
      (await this.isBroadcastFinished(db, broadcast));
    return {
      ...this.toBroadcastSummary(broadcast),
      ...(completed ? { status: "completed" as const } : {}),
    };
  }

  async pauseBroadcast(
    db: dbClient,
    environmentId: number,
    broadcastPublicId: string,
  ) {
    const broadcast = await this.requireBroadcast(
      db,
      environmentId,
      broadcastPublicId,
    );
    await this.assertBroadcastNotFinished(db, broadcast);
    const updated = await workflowBroadcastRepo.pauseBroadcast(
      db,
      broadcast.id,
    );
    if (!updated) {
      throw new ConflictException(
        `Broadcast can't be paused while ${broadcast.status}`,
      );
    }
    return this.toBroadcastSummary(updated);
  }

  async resumeBroadcast(
    db: dbClient,
    environmentId: number,
    broadcastPublicId: string,
  ) {
    const broadcast = await this.requireBroadcast(
      db,
      environmentId,
      broadcastPublicId,
    );
    // An API retry while rescheduling is outstanding must not shift timestamps twice.
    if (
      broadcast.resumeToken &&
      (broadcast.status === "pending" || broadcast.status === "queued")
    ) {
      await this.queueResume(broadcast.id, broadcast.resumeToken);
      return this.toBroadcastSummary(broadcast);
    }
    const updated = await workflowBroadcastRepo.resumeBroadcast(
      db,
      broadcast.id,
    );
    if (!updated) {
      throw new ConflictException(
        `Broadcast can't be resumed while ${broadcast.status}`,
      );
    }

    if (updated.resumeToken)
      await this.queueResume(updated.id, updated.resumeToken);
    return this.toBroadcastSummary(updated);
  }

  async queueResume(id: number, resumeToken: string) {
    try {
      await this.broadcastResumeQueue.add(
        BROADCAST_RESUME_JOB_NAME,
        { broadcastId: id, resumeToken } satisfies BroadcastResumeJobData,
        {
          jobId: `broadcast-resume-${id}-${resumeToken}`,
          attempts: 3,
          backoff: { type: "exponential", delay: 60_000 },
          removeOnComplete: true,
          removeOnFail: true,
        },
      );
    } catch {
      Logger.warn(
        `Broadcast ${id} awaits resume recovery`,
        WorkflowService.name,
      );
    }
  }

  async recoverDispatch(db: dbClient, id: number) {
    const state = await this.broadcastDispatchQueue.getJobState(
      `broadcast-dispatch-${id}`,
    );
    if (state === "failed") {
      await workflowBroadcastRepo.markBroadcastFailed(db, id);
    } else if (state === "unknown") {
      await this.dispatchCampaign(db, id);
    }
  }

  private async enqueueDispatch(broadcastId: number, jobId?: string) {
    await this.broadcastDispatchQueue.add(
      BROADCAST_DISPATCH_JOB_NAME,
      { broadcastId } satisfies BroadcastDispatchJobData,
      {
        jobId,
        attempts: 3,
        backoff: { type: "exponential", delay: 60_000 },
        removeOnComplete: true,
        removeOnFail: 1000,
      },
    );
  }

  async cancelBroadcast(
    db: dbClient,
    environmentId: number,
    broadcastPublicId: string,
  ) {
    const broadcast = await this.requireBroadcast(
      db,
      environmentId,
      broadcastPublicId,
    );
    await this.assertBroadcastNotFinished(db, broadcast);
    const updated = await workflowBroadcastRepo.transitionBroadcastStatus(
      db,
      broadcast.id,
      ["pending", "queued", "paused"],
      "cancelled",
    );
    if (!updated) {
      throw new ConflictException(
        `Broadcast can't be cancelled while ${broadcast.status}`,
      );
    }
    return this.toBroadcastSummary(updated);
  }

  private successRate(sent: number, failed: number): number | null {
    const totalAttempted = sent + failed;
    return totalAttempted > 0 ? sent / totalAttempted : null;
  }

  private toTriggerDtos(
    triggers: WorkflowTriggerRow[],
    action: WorkflowTriggerRow["action"],
    connectedSources: Set<string>,
    labels = new Map<string, string>(),
  ) {
    return triggers
      .filter((t) => t.action === action)
      .map((t) => ({
        source: t.source,
        event: t.event,
        label:
          t.source === "lists"
            ? (labels.get(t.event) ?? "Archived list")
            : (inboundSource(t.source)?.events.find((e) => e.name === t.event)
                ?.label ?? t.event),
        active:
          t.source === "lists"
            ? labels.has(t.event)
            : connectedSources.has(t.source),
      }));
  }

  private async connectedSources(db: dbClient, environmentId: number) {
    const integrations = await environmentIntegrationsRepo.listByEnvironment(
      db,
      environmentId,
    );
    return new Set(
      integrations
        .filter(
          (i) => Object.hasOwn(INBOUND_SOURCES, i.type) && isSourceReady(i),
        )
        .map((i) => i.type),
    );
  }

  private validateTriggers(
    type: "automation" | "broadcast",
    triggers: WorkflowTriggerInput[],
    connectedSources: Set<string>,
    current: WorkflowTriggerInput[] = [],
  ): WorkflowTriggerInput[] {
    if (triggers.length > 0 && type === "broadcast") {
      throw new BadRequestException(
        "Broadcast workflows can't have triggers or exit conditions; use an automation workflow",
      );
    }
    for (const trigger of triggers) {
      if (trigger.source === "lists") continue;
      const source = inboundSource(trigger.source);
      if (!source) {
        throw new BadRequestException(
          `Unknown trigger source "${trigger.source}". Available: ${Object.keys(INBOUND_SOURCES).join(", ")}`,
        );
      }
      if (!isTriggerEvent(source, trigger.event)) {
        throw new BadRequestException(
          `Unknown ${source.name} event "${trigger.event}". Use one of ${source.events.map((e) => e.name).join(", ")}, or a raw event type such as checkout.session.completed`,
        );
      }
      const isNew = !current.some(
        (t) => t.source === trigger.source && t.event === trigger.event,
      );
      if (isNew && !connectedSources.has(trigger.source)) {
        throw new BadRequestException(
          `Connect the ${source.name} integration before adding its triggers or exit conditions`,
        );
      }
    }
    const seen = new Set<string>();
    return triggers.filter((t) => {
      const id = `${t.source}:${t.event}`;
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  }

  private assertCompleteSteps(steps: unknown[]) {
    if (!steps.length)
      throw new BadRequestException("Add at least one step before activation.");
    for (const [index, raw] of steps.entries()) {
      const parsed = WorkflowStepSchema.safeParse(raw);
      if (
        !parsed.success ||
        (parsed.data.type === "email"
          ? !parsed.data.subject.trim() || !hasEmailBody(parsed.data.body)
          : !parsed.data.url || !parsed.data.body.trim())
      ) {
        throw new BadRequestException(
          "Step " + (index + 1) + " is incomplete.",
        );
      }
    }
  }

  private toStepInputs(steps: WorkflowStepInput[]) {
    return steps.map((s) => {
      const { type, delayMs, ...config } = s;
      return { type, delayMs, config };
    });
  }

  // Replaces any webhook URL that is the redacted form of an existing step's URL
  // with the real one, so read-modify-write updates don't clobber secrets.
  private restoreRedactedWebhookUrls(
    steps: WorkflowStepInput[],
    existingSteps: WorkflowStepRow[],
  ): WorkflowStepInput[] {
    const aliases = webhookAliases(existingSteps);
    const urls = new Map<string, string>();
    for (const step of existingSteps) {
      const alias = aliases.get(step.publicId);
      if (alias && typeof step.config.url === "string")
        urls.set(alias, step.config.url);
    }
    return steps.map((step) => {
      if (step.type !== "webhook" || !step.url) return step;
      const url = urls.get(step.url);
      if (url) return { ...step, url };
      if (new URL(step.url).pathname.startsWith("/***"))
        throw new BadRequestException(
          "Unrecognized or ambiguous webhook URL. Reload the workflow or enter the full URL.",
        );
      return step;
    });
  }

  private async validateLists(
    db: dbClient,
    env: number,
    data: Pick<UpdateWorkflowData, "steps" | "triggers" | "exitConditions">,
    stored: WorkflowStepRow[] = [],
  ) {
    if (data.exitConditions?.some((t) => t.source === "lists"))
      throw new BadRequestException("List events are start triggers only.");
    const ids = new Set<string>();
    for (const step of stored)
      if (step.type === "email" && typeof step.config.listId === "string")
        ids.add(step.config.listId);
    for (const step of data.steps ?? [])
      if (step.type === "email" && step.listId) ids.add(step.listId);
    for (const t of data.triggers ?? []) {
      if (t.source !== "lists") continue;
      const match = /^(?:subscribed|unsubscribed):([a-z0-9]{12})$/.exec(
        t.event,
      );
      if (!match?.[1]) throw new BadRequestException("Unknown list event.");
      ids.add(match[1]);
    }
    if (!ids.size) return;
    for (const list of await topics(db, env)) ids.delete(list.publicId);
    if (ids.size)
      throw new BadRequestException(
        "Choose an active list in this environment.",
      );
  }
  async createWorkflow(
    db: dbClient,
    environment: EnvironmentRef,
    data: CreateWorkflowData,
  ) {
    await this.validateLists(db, environment.id, data);
    if (data.status !== "draft") this.assertCompleteSteps(data.steps);
    const environmentId = environment.id;
    const connectedSources = await this.connectedSources(db, environmentId);
    const { workflow, steps, triggers } = await workflowRepo
      .createWorkflow(db, {
        environmentId,
        key: data.key,
        name: data.name,
        description: data.description ?? null,
        type: data.type,
        status: data.status,
        channels: data.channels ?? null,
        steps: this.toStepInputs(data.steps),
        triggers: this.validateTriggers(
          data.type,
          data.triggers ?? [],
          connectedSources,
        ),
        exitConditions: this.validateTriggers(
          data.type,
          data.exitConditions ?? [],
          connectedSources,
        ),
        createdBy: data.createdBy,
      })
      .catch((error: unknown) => {
        if (isUniqueViolation(error))
          throw new ConflictException(
            "This workflow key is already in use. Choose another key.",
          );
        throw error;
      });

    return this.toWorkflowDto(
      workflow,
      steps,
      triggers,
      connectedSources,
      environment.publicId,
      await this.listLabels(db, environment.id, triggers),
    );
  }

  async duplicateWorkflow(
    db: dbClient,
    environment: EnvironmentRef,
    workflowPublicId: string,
    createdBy: number | null,
  ) {
    const source = await workflowRepo.getWorkflowDefinition(
      db,
      environment.id,
      workflowPublicId,
    );
    if (!source) throw new NotFoundException("Workflow not found");
    const connectedSources = await this.connectedSources(db, environment.id);
    const { workflow, steps, triggers } = await workflowRepo.createWorkflow(
      db,
      {
        environmentId: environment.id,
        key: source.key.slice(0, 230) + "-copy-" + generateUID(),
        name: Array.from("Copy of " + source.name)
          .slice(0, 255)
          .join(""),
        description: source.description,
        channels: source.channels,
        status: source.status === "draft" ? "draft" : "paused",
        steps: source.steps,
        triggers: source.triggers.filter((t) => t.action === "start"),
        exitConditions: source.triggers.filter((t) => t.action === "exit"),
        createdBy,
      },
    );
    return this.toWorkflowDto(
      workflow,
      steps,
      triggers,
      connectedSources,
      environment.publicId,
      await this.listLabels(db, environment.id, triggers),
    );
  }

  async listWorkflows(
    db: dbClient,
    environment: EnvironmentRef,
    opts: {
      limit: number;
      offset: number;
      type?: "automation" | "broadcast";
      q?: string;
    },
  ) {
    const environmentId = environment.id;
    const rows = await workflowRepo.listWorkflows(db, environmentId, opts);
    if (!rows.length)
      return { workflows: [], limit: opts.limit, offset: opts.offset };
    const ids = rows.map((workflow) => workflow.id);
    const [steps, triggers, connectedSources] = await Promise.all([
      workflowRepo.listStepsForWorkflows(db, ids),
      workflowRepo.listTriggersForWorkflows(db, ids),
      this.connectedSources(db, environmentId),
    ]);
    const labels = await this.listLabels(db, environmentId, triggers);
    const workflowSteps = groupByWorkflow(steps);
    const workflowTriggers = groupByWorkflow(triggers);
    const workflows = rows.map((workflow) => ({
      lastTriggeredAt: workflow.runs[0]?.triggeredAt.toISOString() ?? null,
      ...this.toWorkflowDto(
        workflow,
        workflowSteps.get(workflow.id) ?? [],
        workflowTriggers.get(workflow.id) ?? [],
        connectedSources,
        environment.publicId,
        labels,
      ),
    }));

    return { workflows, limit: opts.limit, offset: opts.offset };
  }

  async getWorkflow(
    db: dbClient,
    environment: EnvironmentRef,
    workflowPublicId: string,
  ) {
    const environmentId = environment.id;
    const workflow = await workflowRepo.getWorkflowDefinition(
      db,
      environmentId,
      workflowPublicId,
    );
    if (!workflow) throw new NotFoundException("Workflow not found");

    const { steps, triggers } = workflow;
    const [connectedSources, counts, bounceBreakdown] = await Promise.all([
      this.connectedSources(db, environmentId),
      workflowRunRepo.getWorkflowStepCounts(db, workflow.id),
      workflowRunRepo.getWorkflowBounceBreakdown(db, workflow.id),
    ]);

    return {
      ...this.toWorkflowDto(
        workflow,
        steps,
        triggers,
        connectedSources,
        environment.publicId,
        await this.listLabels(db, environmentId, triggers),
      ),
      sentCount: counts.sent,
      failedCount: counts.failed,
      skippedCount: counts.skipped,
      pendingCount: counts.pending,
      bouncedCount: counts.bounced,
      hardBounceCount: bounceBreakdown.hard,
      softBounceCount: bounceBreakdown.soft,
      successRate: this.successRate(counts.sent, counts.failed),
    };
  }

  async updateWorkflow(
    db: dbClient,
    environment: EnvironmentRef,
    workflowPublicId: string,
    data: UpdateWorkflowData,
  ) {
    const environmentId = environment.id;
    const existing = await workflowRepo.getWorkflowByPublicId(
      db,
      environmentId,
      workflowPublicId,
    );
    if (!existing) throw new NotFoundException("Workflow not found");

    const draft = existing.status === "draft";
    if (
      draft
        ? data.draftRevision !== existing.draftRevision
        : data.draftRevision !== undefined
    ) {
      throw workflowChanged();
    }
    const connectedSources = await this.connectedSources(db, environmentId);
    const current = await workflowRepo.listTriggersForWorkflow(db, existing.id);
    const validate = (
      action: WorkflowTriggerRow["action"],
      given: WorkflowTriggerInput[] | undefined,
    ) =>
      given &&
      this.validateTriggers(
        existing.type,
        given,
        connectedSources,
        current.filter((t) => t.action === action),
      );
    const newTriggers = validate("start", data.triggers);
    const newExitConditions = validate("exit", data.exitConditions);

    const changes = {
      key: data.key,
      name: data.name,
      description: data.description,
      status: data.status,
      channels: data.channels
        ? mergeChannels(existing.channels, data.channels)
        : undefined,
      updatedBy: data.updatedBy,
    };
    const activating = data.status === "active" && existing.status !== "active";
    const stored =
      data.steps || (draft && data.status) || activating
        ? await workflowRepo.listStepsForWorkflow(db, existing.id)
        : [];
    await this.validateLists(
      db,
      environmentId,
      {
        ...data,
        triggers:
          data.triggers ??
          (activating
            ? current.filter((t) => t.action === "start")
            : undefined),
      },
      activating && !data.steps ? stored : [],
    );
    const next = data.steps
      ? this.restoreRedactedWebhookUrls(data.steps, stored)
      : undefined;
    if ((draft && data.status) || (!draft && next))
      this.assertCompleteSteps(
        next ??
          stored.map((step) => ({
            ...step.config,
            type: step.type,
            delayMs: step.delayMs,
          })),
      );

    const result = await workflowRepo
      .saveWorkflowDefinition(
        db,
        existing,
        changes,
        next ? this.toStepInputs(next) : undefined,
        newTriggers,
        newExitConditions,
      )
      .catch((error: unknown) => {
        if (isUniqueViolation(error))
          throw new ConflictException(
            "This workflow key is already in use. Choose another key.",
          );
        throw error;
      });
    if (!result) throw workflowChanged();
    return this.toWorkflowDto(
      result.workflow,
      result.steps,
      result.triggers,
      connectedSources,
      environment.publicId,
      await this.listLabels(db, environment.id, result.triggers),
    );
  }

  async deleteWorkflow(
    db: dbClient,
    environmentId: number,
    workflowPublicId: string,
    deletedBy: number | null,
  ) {
    const existing = await workflowRepo.getWorkflowByPublicId(
      db,
      environmentId,
      workflowPublicId,
    );
    if (!existing) throw new NotFoundException("Workflow not found");

    const deleted = await workflowRepo.softDeleteWorkflow(
      db,
      existing.id,
      deletedBy,
    );
    if (!deleted) throw new NotFoundException("Workflow not found");
  }

  async triggerWorkflow(
    db: dbClient,
    environmentId: number,
    input: TriggerWorkflowData,
  ) {
    const workflow = await workflowRepo.getWorkflowByKey(
      db,
      environmentId,
      input.key,
    );
    if (!workflow) throw new NotFoundException("Workflow not found");

    const event = input.listEvent;
    if (event && workflow.id !== event.workflowId)
      throw new NotFoundException("Workflow no longer available");
    if (workflow.status === "draft")
      return { triggered: false as const, reason: "workflow_draft" };
    if (workflow.status === "paused") {
      return { triggered: false as const, reason: "workflow_paused" };
    }

    const steps = await workflowRepo.listStepsForWorkflow(db, workflow.id);
    if (steps.length === 0) {
      return { triggered: false as const, reason: "workflow_has_no_steps" };
    }

    const subscriber =
      (await subscriberRepo.findSubscriberForUpsert(
        db,
        environmentId,
        input.subscriber,
      )) ?? (await this.createTriggeredSubscriber(db, environmentId, input));
    if (!subscriber) throw new NotFoundException("Subscriber not found");

    if (input.idempotencyKey) {
      const existing = await this.resumeExistingRun(
        db,
        environmentId,
        input.idempotencyKey,
      );
      if (existing) return existing;
    }

    try {
      const { run } = await createRunForSubscriber(db, this.queue, {
        workflowId: workflow.id,
        steps: event
          ? steps.map((step) =>
              step.type !== "email"
                ? step
                : {
                    ...step,
                    config: {
                      ...step.config,
                      listId: event.listId,
                      listRevision: event.revision,
                      blockListEmail:
                        !event.subscribed ||
                        (!!step.config.listId &&
                          step.config.listId !== event.listId),
                    },
                  },
            )
          : steps,
        environmentId,
        subscriberId: subscriber.id,
        payload: input.payload,
        createdBy: input.triggeredBy,
        idempotencyKey: input.idempotencyKey,
      });
      return { triggered: true as const, runPublicId: run.publicId };
    } catch (error) {
      if (!input.idempotencyKey || !isUniqueViolation(error)) throw error;
      const existing = await this.resumeExistingRun(
        db,
        environmentId,
        input.idempotencyKey,
      );
      if (!existing) throw error;
      return existing;
    }
  }

  private async createTriggeredSubscriber(
    db: dbClient,
    environmentId: number,
    input: TriggerWorkflowData,
  ) {
    if (!input.subscriber.email) return undefined;
    try {
      const subscriber = await subscriberRepo.createSubscriber(db, {
        environmentId,
        ...input.subscriber,
        createdBy: input.triggeredBy,
        createdVia: input.createdVia ?? "api",
      });
      if (!subscriber) return undefined;
      await subscriberRepo.createSubscriberPreferences(db, {
        subscriberId: subscriber.id,
        email: true,
      });
      return subscriber;
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      return subscriberRepo.findSubscriberForUpsert(
        db,
        environmentId,
        input.subscriber,
      );
    }
  }

  // Queues any steps of an earlier attempt's run that never made it onto the
  // queue, e.g. because that attempt crashed straight after creating the run.
  private async resumeExistingRun(
    db: dbClient,
    environmentId: number,
    idempotencyKey: string,
  ) {
    const run = await workflowRunRepo.getRunByIdempotencyKey(
      db,
      environmentId,
      idempotencyKey,
    );
    if (!run) return undefined;
    const unqueued = await workflowRunRepo.listUnqueuedPendingSteps(db, run.id);
    await queueRunSteps(db, this.queue, unqueued);
    return { triggered: true as const, runPublicId: run.publicId };
  }

  async listRuns(
    db: dbClient,
    environmentId: number,
    workflowPublicId: string,
    opts: { limit: number; offset: number; q?: string },
  ) {
    const workflow = await workflowRepo.getWorkflowByPublicId(
      db,
      environmentId,
      workflowPublicId,
    );
    if (!workflow) throw new NotFoundException("Workflow not found");

    const runs = await workflowRunRepo.listRunsForWorkflow(
      db,
      workflow.id,
      opts,
    );

    return {
      runs: runs.map((run) => ({
        publicId: run.publicId,
        status: run.status,
        triggeredAt: run.triggeredAt.toISOString(),
        completedAt: run.completedAt?.toISOString() ?? null,
        subscriber: {
          ...(run.subscriber.deletedAt ? { deleted: true } : {}),
          publicId: run.subscriber.publicId,
          email: run.subscriber.email,
          name: run.subscriber.name,
          externalId: run.subscriber.externalId,
        },
        steps: run.steps.map((step) =>
          runStepSummary(step, !run.subscriber.deletedAt),
        ),
      })),
      limit: opts.limit,
      offset: opts.offset,
    };
  }

  async listRunsForEnvironment(
    db: dbClient,
    environmentId: number,
    opts: { limit: number; offset: number; q?: string; publicId?: string },
  ) {
    const runs = await workflowRunRepo.listRunsForEnvironment(
      db,
      environmentId,
      opts,
    );

    return {
      runs: runs.map((run) => ({
        publicId: run.publicId,
        status: run.status,
        triggeredAt: run.triggeredAt.toISOString(),
        completedAt: run.completedAt?.toISOString() ?? null,
        ...(run.broadcast
          ? {
              broadcast: {
                publicId: run.broadcast.publicId,
                ...(run.broadcast.deletedAt ? { deleted: true } : {}),
                name: run.workflow.name,
              },
            }
          : {
              workflow: {
                publicId: run.workflow.publicId,
                ...(run.workflow.deletedAt ? { deleted: true } : {}),
                key: run.workflow.key,
                name: run.workflow.name,
              },
            }),
        subscriber: {
          ...(run.subscriber.deletedAt ? { deleted: true } : {}),
          publicId: run.subscriber.publicId,
          email: run.subscriber.email,
          name: run.subscriber.name,
          externalId: run.subscriber.externalId,
        },
        steps: run.steps.map((step) =>
          runStepSummary(step, !run.subscriber.deletedAt),
        ),
      })),
      limit: opts.limit,
      offset: opts.offset,
    };
  }

  async cancelPendingRunsForSubscriber(
    db: dbClient,
    subscriberId: number,
    reason: string,
    scope?: RunScope,
  ): Promise<number> {
    const { count, jobIds } = await workflowRunRepo.cancelPendingForSubscriber(
      db,
      subscriberId,
      reason,
      scope,
    );
    await this.removeCancelledJobs(jobIds);
    return count;
  }

  async removeCancelledJobs(jobIds: string[]) {
    await Promise.all(
      jobIds.map((id) => this.queue.remove(id).catch(() => undefined)),
    );
  }

  async listEnvironmentBroadcasts(
    db: dbClient,
    environmentId: number,
    opts: { limit: number; offset: number; q?: string },
  ) {
    const rows = await workflowBroadcastRepo.listEnvironmentBroadcasts(
      db,
      environmentId,
      opts,
    );
    return {
      broadcasts: rows.map(({ broadcast, workflowName, completed }) => ({
        ...this.toBroadcastSummary(broadcast),
        name: workflowName,
        ...(completed ? { status: "completed" as const } : {}),
      })),
      limit: opts.limit,
      offset: opts.offset,
    };
  }

  private async broadcastDetail(
    db: dbClient,
    broadcast: NonNullable<
      Awaited<
        ReturnType<
          typeof workflowBroadcastRepo.getEnvironmentBroadcastByPublicId
        >
      >
    >,
  ) {
    const [counts, bounceBreakdown] = await Promise.all([
      workflowBroadcastRepo.getBroadcastStepCounts(db, broadcast.id),
      workflowBroadcastRepo.getBroadcastBounceBreakdown(db, broadcast.id),
    ]);

    return {
      ...(await this.withCompletedStatus(db, broadcast)),
      sentCount: counts.sent,
      failedCount: counts.failed + (broadcast.setupFailedCount ?? 0),
      skippedCount: counts.skipped,
      pendingCount: counts.pending,
      bouncedCount: counts.bounced,
      hardBounceCount: bounceBreakdown.hard,
      softBounceCount: bounceBreakdown.soft,
      successRate: this.successRate(
        counts.sent,
        counts.failed + (broadcast.setupFailedCount ?? 0),
      ),
    };
  }

  async recordBounceEvent(
    db: dbClient,
    data: {
      runStepPublicId: string;
      bounceType: "hard" | "soft";
      reason: string;
    },
  ) {
    const runStep = await workflowRunRepo.getRunStepByPublicId(
      db,
      data.runStepPublicId,
    );
    if (!runStep) throw new NotFoundException("Run step not found");

    // Deterministic jobId: a retried/duplicate webhook delivery (any bounce
    // source retrying on a non-2xx) no-ops instead of double-recording.
    await this.bounceEventsQueue.add(
      BOUNCE_EVENT_JOB_NAME,
      {
        runStepId: runStep.id,
        bounceType: data.bounceType,
        reason: data.reason,
      } satisfies BounceEventJobData,
      {
        jobId: `bounce-${runStep.id}`,
        attempts: 3,
        backoff: { type: "exponential", delay: 60_000 },
        removeOnComplete: true,
        removeOnFail: 1000,
      },
    );
  }
}
