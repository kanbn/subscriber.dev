import type { SQL } from "drizzle-orm";
import {
  and,
  asc,
  count,
  desc,
  eq,
  ilike,
  inArray,
  isNull,
  ne,
  or,
  sql,
} from "drizzle-orm";

import type { dbClient } from "@subscriber.dev/db/client";
import type {
  SentEmailContent,
  WorkflowRunStepStatus,
} from "@subscriber.dev/db/schema";
import {
  broadcastSetupFailures,
  sentEmails,
  subscribers,
  workflowBroadcasts,
  workflowRuns,
  workflowRunSteps,
  workflows,
} from "@subscriber.dev/db/schema";
import { generateUID } from "@subscriber.dev/shared/utils";

import { literalSubstring } from "./search.js";

export class BroadcastStoppedError extends Error {}

interface RunStepInput {
  stepId: number;
  stepOrder: number;
  type: string;
  configSnapshot: Record<string, unknown>;
  scheduledAt: Date;
}

export const createRunWithSteps = async (
  db: dbClient,
  data: {
    workflowId: number;
    environmentId: number;
    subscriberId: number;
    payload: Record<string, unknown> | null;
    createdBy: number | null;
    broadcastId?: number | null;
    idempotencyKey?: string | null;
    steps: RunStepInput[];
  },
) => {
  return await db.transaction(async (tx) => {
    // Serialize setup with cancellation so a late setup job cannot add outstanding work.
    if (data.broadcastId != null) {
      const [active] = await tx
        .select({ failures: workflowBroadcasts.setupFailedCount })
        .from(workflowBroadcasts)
        .where(
          and(
            eq(workflowBroadcasts.id, data.broadcastId),
            isNull(workflowBroadcasts.deletedAt),
            inArray(workflowBroadcasts.status, ["pending", "queued", "paused"]),
          ),
        )
        .for("share");
      if (!active) throw new BroadcastStoppedError();
      if (
        active.failures &&
        (await tx.query.broadcastSetupFailures.findFirst({
          where: and(
            eq(broadcastSetupFailures.broadcastId, data.broadcastId),
            eq(broadcastSetupFailures.subscriberId, data.subscriberId),
          ),
        }))
      )
        throw new BroadcastStoppedError();
    }
    const [run] = await tx
      .insert(workflowRuns)
      .values({
        publicId: generateUID(),
        workflowId: data.workflowId,
        environmentId: data.environmentId,
        subscriberId: data.subscriberId,
        payload: data.payload,
        broadcastId: data.broadcastId ?? null,
        idempotencyKey: data.idempotencyKey ?? null,
        createdBy: data.createdBy,
      })
      .returning();

    if (!run) throw new Error("Failed to create workflow run");

    const runStepRows = await tx
      .insert(workflowRunSteps)
      .values(
        data.steps.map((s) => ({
          publicId: generateUID(),
          runId: run.id,
          stepId: s.stepId,
          stepOrder: s.stepOrder,
          type: s.type,
          configSnapshot: s.configSnapshot,
          scheduledAt: s.scheduledAt,
        })),
      )
      .returning();

    return { run, runSteps: runStepRows };
  });
};

export const setRunStepBullJobId = async (
  db: dbClient,
  runStepId: number,
  jobId: string,
) => {
  await db
    .update(workflowRunSteps)
    .set({ bullJobId: jobId, updatedAt: new Date() })
    .where(eq(workflowRunSteps.id, runStepId));
};

export const getRunStepById = async (db: dbClient, id: number) => {
  return await db.query.workflowRunSteps.findFirst({
    where: eq(workflowRunSteps.id, id),
  });
};

export const getRunStepByBullJobId = async (
  db: dbClient,
  bullJobId: string,
) => {
  return await db.query.workflowRunSteps.findFirst({
    where: eq(workflowRunSteps.bullJobId, bullJobId),
  });
};

export const getRunStepByPublicId = async (db: dbClient, publicId: string) => {
  return await db.query.workflowRunSteps.findFirst({
    where: eq(workflowRunSteps.publicId, publicId),
  });
};

export const getRunStepByProviderMessageId = async (
  db: dbClient,
  environmentId: number,
  providerMessageId: string,
) => {
  return await db.query.workflowRunSteps.findFirst({
    where: and(
      eq(workflowRunSteps.providerMessageId, providerMessageId),
      inArray(
        workflowRunSteps.runId,
        db
          .select({ id: workflowRuns.id })
          .from(workflowRuns)
          .where(eq(workflowRuns.environmentId, environmentId)),
      ),
    ),
  });
};

export const getRunById = async (db: dbClient, id: number) => {
  return await db.query.workflowRuns.findFirst({
    where: eq(workflowRuns.id, id),
    with: { workflow: { columns: { channels: true } } },
  });
};

export const listUnqueuedPendingSteps = async (db: dbClient, runId: number) => {
  return await db
    .select({
      id: workflowRunSteps.id,
      scheduledAt: workflowRunSteps.scheduledAt,
    })
    .from(workflowRunSteps)
    .where(
      and(
        eq(workflowRunSteps.runId, runId),
        eq(workflowRunSteps.status, "pending"),
        isNull(workflowRunSteps.bullJobId),
      ),
    );
};

export const updateRunStepStatus = async (
  db: dbClient,
  id: number,
  status: Extract<
    WorkflowRunStepStatus,
    "sent" | "skipped" | "failed" | "cancelled"
  >,
  errorMessage?: string,
  providerMessageId?: string,
) => {
  await db
    .update(workflowRunSteps)
    .set({
      status,
      errorMessage: errorMessage ?? null,
      sentAt: status === "sent" ? new Date() : undefined,
      providerMessageId,
      updatedAt: new Date(),
    })
    .where(
      and(eq(workflowRunSteps.id, id), eq(workflowRunSteps.status, "pending")),
    );
};

// Claim only at provider handoff. Concurrent deliveries and cancellation compete
// on the same pending row, so only one can win.
export async function claimWorkflowEmail(db: dbClient, id: number) {
  const token = generateUID();
  const [claimed] = await db
    .update(workflowRunSteps)
    .set({ deliveryToken: token, deliveryStartedAt: sql`now()` })
    .where(
      and(
        eq(workflowRunSteps.id, id),
        eq(workflowRunSteps.status, "pending"),
        isNull(workflowRunSteps.deliveryToken),
      ),
    )
    .returning({ id: workflowRunSteps.id });
  return claimed ? token : null;
}

export async function releaseWorkflowEmail(
  db: dbClient,
  id: number,
  token: string,
) {
  await db
    .update(workflowRunSteps)
    .set({ deliveryToken: null, deliveryStartedAt: null })
    .where(
      and(
        eq(workflowRunSteps.id, id),
        eq(workflowRunSteps.deliveryToken, token),
      ),
    );
}

// A stalled worker may have handed off the message even if its Redis update failed.
export async function expireWorkflowEmail(
  db: dbClient,
  id: number,
  token: string,
) {
  const [expired] = await db
    .update(workflowRunSteps)
    .set({
      status: "failed",
      errorMessage: "Delivery outcome unknown after worker timeout",
      updatedAt: new Date(),
      deliveryToken: null,
      deliveryStartedAt: null,
    })
    .where(
      and(
        eq(workflowRunSteps.id, id),
        eq(workflowRunSteps.status, "pending"),
        eq(workflowRunSteps.deliveryToken, token),
        sql`${workflowRunSteps.deliveryStartedAt} <= now() - interval '10 minutes'`,
      ),
    )
    .returning({ id: workflowRunSteps.id });
  return Boolean(expired);
}

export const recordSentEmail = async (
  db: dbClient,
  runStepId: number,
  providerMessageId: string | undefined,
  content: SentEmailContent,
  sentAt = new Date(),
  workflowToken?: string,
) =>
  db.transaction(async (tx) => {
    const [step] = await tx
      .update(workflowRunSteps)
      .set({
        status: "sent",
        ...(workflowToken
          ? { deliveryToken: null, deliveryStartedAt: null }
          : {}),
        sentAt,
        updatedAt: new Date(),
        providerMessageId,
        errorMessage: null,
      })
      .where(
        and(
          eq(workflowRunSteps.id, runStepId),
          isNull(workflowRunSteps.sentAt),
          workflowToken
            ? eq(workflowRunSteps.deliveryToken, workflowToken)
            : undefined,
        ),
      )
      .returning({ id: workflowRunSteps.id });
    if (!step) return;
    await tx
      .insert(sentEmails)
      .values({ runStepId, ...content })
      .onConflictDoNothing();
  });

export const markRunStepBounced = async (
  db: dbClient,
  id: number,
  data: { bounceType: "hard" | "soft"; reason: string },
) => {
  await db
    .update(workflowRunSteps)
    .set({
      status: "bounced",
      bounceType: data.bounceType,
      errorMessage: data.reason,
      updatedAt: new Date(),
    })
    .where(eq(workflowRunSteps.id, id));
};

export interface RunScope {
  workflowId: number;
  keepIdempotencyKey?: string;
}

const scopeFilters = (scope: RunScope | undefined) =>
  scope
    ? [
        eq(workflowRuns.workflowId, scope.workflowId),
        scope.keepIdempotencyKey === undefined
          ? undefined
          : or(
              isNull(workflowRuns.idempotencyKey),
              ne(workflowRuns.idempotencyKey, scope.keepIdempotencyKey),
            ),
      ]
    : [];

export const cancelPendingForSubscriber = (
  db: dbClient,
  subscriberId: number,
  reason: string,
  scope?: RunScope,
) =>
  db.transaction((tx) =>
    cancelPendingInTransaction(tx, [subscriberId], reason, scope),
  );

export async function cancelPendingInTransaction(
  tx: Parameters<Parameters<dbClient["transaction"]>[0]>[0],
  subscriberIds: number[],
  reason: string,
  scope?: RunScope,
) {
  const activeRuns = tx
    .select({ id: workflowRuns.id })
    .from(workflowRuns)
    .where(
      and(
        inArray(workflowRuns.subscriberId, subscriberIds),
        ...scopeFilters(scope),
        eq(workflowRuns.status, "active"),
      ),
    );
  // A claimed job may be the only remaining copy of a provider receipt.
  // Preserve the token and the job so a late acceptance still records the send.
  const steps = await tx
    .update(workflowRunSteps)
    .set({ status: "cancelled", errorMessage: reason, updatedAt: new Date() })
    .where(
      and(
        inArray(workflowRunSteps.runId, activeRuns),
        eq(workflowRunSteps.status, "pending"),
      ),
    )
    .returning({
      runId: workflowRunSteps.runId,
      bullJobId: workflowRunSteps.bullJobId,
      deliveryToken: workflowRunSteps.deliveryToken,
    });
  if (!steps.length) return { count: 0, jobIds: [] };
  const cancelled = await tx
    .update(workflowRuns)
    .set({ status: "cancelled", completedAt: new Date() })
    .where(
      and(
        inArray(workflowRuns.id, [...new Set(steps.map((s) => s.runId))]),
        eq(workflowRuns.status, "active"),
      ),
    )
    .returning({ id: workflowRuns.id });
  return {
    count: cancelled.length,
    jobIds: steps.flatMap((s) =>
      s.bullJobId && !s.deliveryToken ? [s.bullJobId] : [],
    ),
  };
}

export const getRunByIdempotencyKey = async (
  db: dbClient,
  environmentId: number,
  idempotencyKey: string,
) => {
  const [row] = await db
    .select({ id: workflowRuns.id, publicId: workflowRuns.publicId })
    .from(workflowRuns)
    .where(
      and(
        eq(workflowRuns.environmentId, environmentId),
        eq(workflowRuns.idempotencyKey, idempotencyKey),
      ),
    )
    .limit(1);
  return row;
};

export const completeRunIfAllStepsTerminal = async (
  db: dbClient,
  runId: number,
  finalStatus: "completed" | "cancelled" = "completed",
) => {
  const steps = await db.query.workflowRunSteps.findMany({
    where: eq(workflowRunSteps.runId, runId),
  });

  const allTerminal = steps.every((s) => s.status !== "pending");

  if (allTerminal) {
    await db
      .update(workflowRuns)
      .set({ status: finalStatus, completedAt: new Date() })
      .where(
        and(eq(workflowRuns.id, runId), eq(workflowRuns.status, "active")),
      );
  }
};

// Page the run IDs before the relational query aggregates steps for each run.
const runPage = (
  db: dbClient,
  baseScope: SQL,
  opts: { limit: number; offset: number; q?: string; publicId?: string },
) => {
  const scope = opts.publicId
    ? and(baseScope, eq(workflowRuns.publicId, opts.publicId))
    : baseScope;
  const page = db.select({ id: workflowRuns.id }).from(workflowRuns);
  const pattern = opts.q && literalSubstring(opts.q);
  const query = pattern
    ? page
        .innerJoin(workflows, eq(workflows.id, workflowRuns.workflowId))
        .innerJoin(subscribers, eq(subscribers.id, workflowRuns.subscriberId))
        .where(
          and(
            scope,
            or(
              ...[
                workflows.name,
                workflows.key,
                subscribers.name,
                subscribers.email,
                subscribers.externalId,
                subscribers.publicId,
              ].map((col) => ilike(col, pattern)),
              ilike(sql`${workflowRuns.status}::text`, pattern),
            ),
          ),
        )
    : page.where(scope);
  return query
    .orderBy(desc(workflowRuns.triggeredAt), desc(workflowRuns.id))
    .limit(opts.limit)
    .offset(opts.offset);
};

export const listRunsForWorkflow = async (
  db: dbClient,
  workflowId: number,
  opts: { limit: number; offset: number; q?: string },
) => {
  return await db.query.workflowRuns.findMany({
    where: inArray(
      workflowRuns.id,
      runPage(db, eq(workflowRuns.workflowId, workflowId), opts),
    ),
    orderBy: [desc(workflowRuns.triggeredAt), desc(workflowRuns.id)],
    with: {
      steps: {
        orderBy: [asc(workflowRunSteps.stepOrder)],
        with: { sentEmail: { columns: { runStepId: true } } },
      },
      subscriber: true,
    },
  });
};

export const getWorkflowStepCounts = async (
  db: dbClient,
  workflowId: number,
) => {
  const rows = await db
    .select({ status: workflowRunSteps.status, count: count() })
    .from(workflowRunSteps)
    .innerJoin(workflowRuns, eq(workflowRunSteps.runId, workflowRuns.id))
    .where(eq(workflowRuns.workflowId, workflowId))
    .groupBy(workflowRunSteps.status);

  const counts = {
    pending: 0,
    sent: 0,
    skipped: 0,
    failed: 0,
    cancelled: 0,
    bounced: 0,
  };
  for (const row of rows) {
    counts[row.status] = row.count;
  }
  return counts;
};

export const getWorkflowBounceBreakdown = async (
  db: dbClient,
  workflowId: number,
) => {
  const rows = await db
    .select({ bounceType: workflowRunSteps.bounceType, count: count() })
    .from(workflowRunSteps)
    .innerJoin(workflowRuns, eq(workflowRunSteps.runId, workflowRuns.id))
    .where(
      and(
        eq(workflowRuns.workflowId, workflowId),
        eq(workflowRunSteps.status, "bounced"),
      ),
    )
    .groupBy(workflowRunSteps.bounceType);

  const counts = { hard: 0, soft: 0 };
  for (const row of rows) {
    if (row.bounceType) counts[row.bounceType] = row.count;
  }
  return counts;
};

export const listRunsForEnvironment = async (
  db: dbClient,
  environmentId: number,
  opts: { limit: number; offset: number; q?: string; publicId?: string },
) => {
  return await db.query.workflowRuns.findMany({
    where: inArray(
      workflowRuns.id,
      runPage(db, eq(workflowRuns.environmentId, environmentId), opts),
    ),
    orderBy: [desc(workflowRuns.triggeredAt), desc(workflowRuns.id)],
    with: {
      steps: {
        orderBy: [asc(workflowRunSteps.stepOrder)],
        with: { sentEmail: { columns: { runStepId: true } } },
      },
      subscriber: true,
      workflow: true,
      broadcast: { columns: { publicId: true, deletedAt: true } },
    },
  });
};
