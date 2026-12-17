import {
  and,
  asc,
  count,
  eq,
  ilike,
  inArray,
  isNull,
  ne,
  or,
} from "drizzle-orm";

import type { dbClient } from "@subscriber.dev/db/client";
import type {
  WorkflowChannels,
  WorkflowTriggerAction,
} from "@subscriber.dev/db/schema";
import {
  workflows,
  workflowSteps,
  workflowTriggers,
} from "@subscriber.dev/db/schema";
import { generateUID } from "@subscriber.dev/shared/utils";

import { literalSubstring } from "./search.js";

interface WorkflowStepInput {
  type: string;
  delayMs: number;
  config: Record<string, unknown>;
}

export interface WorkflowTriggerInput {
  source: string;
  event: string;
}

export const getWorkflowById = async (db: dbClient, id: number) => {
  return await db.query.workflows.findFirst({
    where: and(eq(workflows.id, id), isNull(workflows.deletedAt)),
  });
};

export const getWorkflowByPublicId = async (
  db: dbClient,
  environmentId: number,
  publicId: string,
) => {
  return await db.query.workflows.findFirst({
    where: and(
      eq(workflows.environmentId, environmentId),
      eq(workflows.type, "automation"),
      eq(workflows.publicId, publicId),
      isNull(workflows.deletedAt),
    ),
  });
};

export const getWorkflowDefinition = (
  db: dbClient,
  environmentId: number,
  publicId: string,
) =>
  db.query.workflows.findFirst({
    where: and(
      eq(workflows.environmentId, environmentId),
      eq(workflows.type, "automation"),
      eq(workflows.publicId, publicId),
      isNull(workflows.deletedAt),
    ),
    with: {
      steps: { orderBy: asc(workflowSteps.stepOrder) },
      triggers: { orderBy: asc(workflowTriggers.id) },
    },
  });

export const getWorkflowByKey = async (
  db: dbClient,
  environmentId: number,
  key: string,
) => {
  return await db.query.workflows.findFirst({
    where: and(
      eq(workflows.environmentId, environmentId),
      eq(workflows.type, "automation"),
      eq(workflows.key, key),
      isNull(workflows.deletedAt),
    ),
  });
};

export const listWorkflows = async (
  db: dbClient,
  environmentId: number,
  opts: {
    limit: number;
    offset: number;
    type?: "automation" | "broadcast";
    q?: string;
  },
) => {
  return await db.query.workflows.findMany({
    where: and(
      eq(workflows.environmentId, environmentId),
      eq(workflows.type, "automation"),
      isNull(workflows.deletedAt),
      opts.type ? eq(workflows.type, opts.type) : undefined,
      opts.q
        ? or(
            ilike(workflows.name, literalSubstring(opts.q)),
            ilike(workflows.key, literalSubstring(opts.q)),
          )
        : undefined,
    ),
    with: {
      runs: {
        columns: { triggeredAt: true },
        orderBy: (runs, { desc }) => [desc(runs.triggeredAt)],
        limit: 1,
      },
    },
    orderBy: [asc(workflows.createdAt), asc(workflows.id)],
    limit: opts.limit,
    offset: opts.offset,
  });
};

export const listStepsForWorkflow = async (
  db: dbClient,
  workflowId: number,
) => {
  return await db.query.workflowSteps.findMany({
    where: eq(workflowSteps.workflowId, workflowId),
    orderBy: asc(workflowSteps.stepOrder),
  });
};

export const listStepsForWorkflows = (db: dbClient, ids: number[]) =>
  db
    .select()
    .from(workflowSteps)
    .where(inArray(workflowSteps.workflowId, ids))
    .orderBy(asc(workflowSteps.workflowId), asc(workflowSteps.stepOrder));

export const listTriggersForWorkflows = (db: dbClient, ids: number[]) =>
  db
    .select()
    .from(workflowTriggers)
    .where(inArray(workflowTriggers.workflowId, ids))
    .orderBy(asc(workflowTriggers.workflowId), asc(workflowTriggers.id));

export const createWorkflow = async (
  db: dbClient,
  data: {
    environmentId: number;
    key?: string;
    name: string;
    description?: string | null;
    type?: "automation" | "broadcast";
    status?: "active" | "paused" | "draft";
    channels?: WorkflowChannels | null;
    steps: WorkflowStepInput[];
    triggers?: WorkflowTriggerInput[];
    exitConditions?: WorkflowTriggerInput[];
    createdBy: number | null;
  },
) => {
  return await db.transaction(async (tx) => {
    const publicId = generateUID();
    const [workflow] = await tx
      .insert(workflows)
      .values({
        publicId,
        environmentId: data.environmentId,
        key: data.key ?? "workflow-" + publicId,
        name: data.name,
        description: data.description ?? null,
        type: data.type ?? "automation",
        status: data.status,
        channels: data.channels ?? null,
        createdBy: data.createdBy,
        updatedBy: data.createdBy,
      })
      .returning();

    if (!workflow) throw new Error("Failed to create workflow");

    const stepRows = data.steps.length
      ? await tx
          .insert(workflowSteps)
          .values(
            data.steps.map((s, i) => ({
              publicId: generateUID(),
              workflowId: workflow.id,
              stepOrder: i,
              type: s.type,
              delayMs: s.delayMs,
              config: s.config,
            })),
          )
          .returning()
      : [];

    const triggerValues = [
      ...(data.triggers ?? []).map((t) => ({ ...t, action: "start" as const })),
      ...(data.exitConditions ?? []).map((t) => ({
        ...t,
        action: "exit" as const,
      })),
    ];
    const triggerRows = triggerValues.length
      ? await tx
          .insert(workflowTriggers)
          .values(
            triggerValues.map((t) => ({
              workflowId: workflow.id,
              environmentId: data.environmentId,
              action: t.action,
              source: t.source,
              event: t.event,
            })),
          )
          .returning()
      : [];

    return { workflow, steps: stepRows, triggers: triggerRows };
  });
};

export const replaceWorkflowSteps = async (
  db: Pick<dbClient, "transaction">,
  workflowId: number,
  steps: WorkflowStepInput[],
) => {
  return await db.transaction(async (tx) => {
    await tx
      .delete(workflowSteps)
      .where(eq(workflowSteps.workflowId, workflowId));

    if (!steps.length) return [];
    return await tx
      .insert(workflowSteps)
      .values(
        steps.map((s, i) => ({
          publicId: generateUID(),
          workflowId,
          stepOrder: i,
          type: s.type,
          delayMs: s.delayMs,
          config: s.config,
        })),
      )
      .returning();
  });
};

export const saveWorkflowDefinition = async (
  db: dbClient,
  existing: Pick<
    typeof workflows.$inferSelect,
    "id" | "status" | "draftRevision"
  >,
  data: {
    key?: string;
    name?: string;
    description?: string | null;
    status?: "active" | "paused";
    channels?: WorkflowChannels | null;
    updatedBy: number | null;
  },
  steps: WorkflowStepInput[] | undefined,
  starts: WorkflowTriggerInput[] | undefined,
  exits: WorkflowTriggerInput[] | undefined,
) =>
  db.transaction(async (tx) => {
    const [workflow] = await tx
      .update(workflows)
      .set({
        ...data,
        updatedAt: new Date(),
        draftRevision: existing.draftRevision + 1,
      })
      .where(
        and(
          eq(workflows.id, existing.id),
          eq(workflows.status, existing.status),
          eq(workflows.draftRevision, existing.draftRevision),
          isNull(workflows.deletedAt),
        ),
      )
      .returning();
    if (!workflow) return;
    if (steps) await replaceWorkflowSteps(tx, workflow.id, steps);
    if (starts) await replaceWorkflowTriggers(tx, workflow, "start", starts);
    if (exits) await replaceWorkflowTriggers(tx, workflow, "exit", exits);
    return {
      workflow,
      steps: await tx
        .select()
        .from(workflowSteps)
        .where(eq(workflowSteps.workflowId, workflow.id))
        .orderBy(asc(workflowSteps.stepOrder)),
      triggers: await tx
        .select()
        .from(workflowTriggers)
        .where(eq(workflowTriggers.workflowId, workflow.id))
        .orderBy(asc(workflowTriggers.id)),
    };
  });

export const softDeleteWorkflow = async (
  db: dbClient,
  id: number,
  deletedBy: number | null,
) => {
  const [result] = await db
    .update(workflows)
    .set({ deletedAt: new Date(), deletedBy, updatedAt: new Date() })
    .where(and(eq(workflows.id, id), isNull(workflows.deletedAt)))
    .returning();

  return result;
};

export const listTriggersForWorkflow = async (
  db: dbClient,
  workflowId: number,
) => {
  return await db
    .select()
    .from(workflowTriggers)
    .where(eq(workflowTriggers.workflowId, workflowId))
    .orderBy(asc(workflowTriggers.id));
};

export const replaceWorkflowTriggers = async (
  db: Pick<dbClient, "transaction">,
  workflow: { id: number; environmentId: number },
  action: WorkflowTriggerAction,
  triggers: WorkflowTriggerInput[],
) => {
  return await db.transaction(async (tx) => {
    await tx
      .delete(workflowTriggers)
      .where(
        and(
          eq(workflowTriggers.workflowId, workflow.id),
          eq(workflowTriggers.action, action),
        ),
      );
    if (triggers.length === 0) return [];

    return await tx
      .insert(workflowTriggers)
      .values(
        triggers.map((t) => ({
          workflowId: workflow.id,
          environmentId: workflow.environmentId,
          action,
          source: t.source,
          event: t.event,
        })),
      )
      .returning();
  });
};

export const listWorkflowsTriggeredBy = async (
  db: dbClient,
  environmentId: number,
  source: string,
  events: string[],
  action: WorkflowTriggerAction = "start",
) => {
  if (events.length === 0) return [];
  return await db
    .selectDistinct({ id: workflows.id, key: workflows.key })
    .from(workflowTriggers)
    .innerJoin(workflows, eq(workflows.id, workflowTriggers.workflowId))
    .where(
      and(
        eq(workflowTriggers.environmentId, environmentId),
        eq(workflowTriggers.action, action),
        ne(workflows.status, "draft"),
        eq(workflowTriggers.source, source),
        inArray(workflowTriggers.event, events),
        isNull(workflows.deletedAt),
      ),
    )
    .orderBy(asc(workflows.id));
};

export const countTriggersForSource = async (
  db: dbClient,
  environmentId: number,
  source: string,
) => {
  const [row] = await db
    .select({ count: count() })
    .from(workflowTriggers)
    .innerJoin(workflows, eq(workflows.id, workflowTriggers.workflowId))
    .where(
      and(
        eq(workflowTriggers.environmentId, environmentId),
        eq(workflowTriggers.source, source),
        isNull(workflows.deletedAt),
      ),
    );
  return row?.count ?? 0;
};
