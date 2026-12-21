import {
  and,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
} from "drizzle-orm";

import type { dbClient } from "@subscriber.dev/db/client";
import type {
  SentEmailContent,
  WorkflowBroadcastStatus,
} from "@subscriber.dev/db/schema";
import {
  broadcastDispatches,
  broadcastSetupFailures,
  sentEmails,
  workflowBroadcasts,
  workflowRuns,
  workflowRunSteps,
  workflows,
  workflowSteps,
} from "@subscriber.dev/db/schema";
import { generateUID } from "@subscriber.dev/shared/utils";

import { holdAudience } from "./managedSending.repo.js";

export const getBroadcastById = async (db: dbClient, id: number) => {
  return await db.query.workflowBroadcasts.findFirst({
    where: and(
      eq(workflowBroadcasts.id, id),
      isNull(workflowBroadcasts.deletedAt),
    ),
  });
};

export const markBroadcastDispatched = async (
  db: dbClient,
  id: number,
  matchedCount: number,
) => {
  await db
    .update(workflowBroadcasts)
    .set({
      matchedCount,
      status: sql`CASE WHEN ${workflowBroadcasts.status}='paused' THEN 'paused' ELSE 'queued' END::"workflowBroadcastStatus"`,
    })
    .where(
      and(
        eq(workflowBroadcasts.id, id),
        isNull(workflowBroadcasts.deletedAt),
        isNull(workflowBroadcasts.matchedCount),
        inArray(workflowBroadcasts.status, ["pending", "paused"]),
      ),
    );
};

export const transitionBroadcastStatus = async (
  db: dbClient,
  id: number,
  from: WorkflowBroadcastStatus[],
  to: WorkflowBroadcastStatus,
) => {
  return db.transaction(async (tx) => {
    const [result] = await tx
      .update(workflowBroadcasts)
      .set({ status: to })
      .where(
        and(
          eq(workflowBroadcasts.id, id),
          isNull(workflowBroadcasts.deletedAt),
          inArray(workflowBroadcasts.status, from),
        ),
      )
      .returning();

    if (result && to === "cancelled")
      await cancelPendingStepsForBroadcast(tx, id, "Broadcast cancelled");
    return result;
  });
};

export const pauseBroadcast = async (db: dbClient, id: number) => {
  const [result] = await db
    .update(workflowBroadcasts)
    .set({ status: "paused", pausedAt: sql`now()`, resumeToken: null })
    .where(
      and(
        eq(workflowBroadcasts.id, id),
        isNull(workflowBroadcasts.deletedAt),
        inArray(workflowBroadcasts.status, ["pending", "queued"]),
      ),
    )
    .returning();

  return result;
};

export const resumeBroadcast = async (db: dbClient, id: number) => {
  return await db.transaction(async (tx) => {
    const [resumed] = await tx
      .update(workflowBroadcasts)
      .set({
        status: sql`CASE WHEN ${workflowBroadcasts.matchedCount} IS NULL THEN 'pending' ELSE 'queued' END::"workflowBroadcastStatus"`,
      })
      .where(
        and(
          eq(workflowBroadcasts.id, id),
          isNull(workflowBroadcasts.deletedAt),
          eq(workflowBroadcasts.status, "paused"),
        ),
      )
      .returning();
    if (!resumed) return undefined;

    if (resumed.pausedAt) {
      await tx
        .update(workflowRunSteps)
        .set({
          scheduledAt: sql`${workflowRunSteps.scheduledAt} + (now()::timestamp - GREATEST((SELECT ${workflowBroadcasts.pausedAt} FROM ${workflowBroadcasts} WHERE ${workflowBroadcasts.id} = ${id}), ${workflowRunSteps.createdAt}))`,
          updatedAt: new Date(),
        })
        .where(
          and(
            inArray(workflowRunSteps.runId, broadcastRunIds(db, id)),
            eq(workflowRunSteps.status, "pending"),
          ),
        );
    }

    const [cleared] = await tx
      .update(workflowBroadcasts)
      .set({ pausedAt: null, resumeToken: generateUID() })
      .where(eq(workflowBroadcasts.id, id))
      .returning();
    return cleared;
  });
};

// The token belongs to a single pause/resume cycle. A late worker from a
// previous cycle must never clear a newer request.
export const pendingResumes = (db: dbClient, after = 0) =>
  db
    .select({
      id: workflowBroadcasts.id,
      token: workflowBroadcasts.resumeToken,
    })
    .from(workflowBroadcasts)
    .where(
      and(
        gt(workflowBroadcasts.id, after),
        isNotNull(workflowBroadcasts.resumeToken),
        isNull(workflowBroadcasts.deletedAt),
        inArray(workflowBroadcasts.status, ["pending", "queued"]),
      ),
    )
    .orderBy(workflowBroadcasts.id)
    .limit(100);

export const finishResume = (db: dbClient, id: number, token: string) =>
  db
    .update(workflowBroadcasts)
    .set({ resumeToken: null })
    .where(
      and(
        eq(workflowBroadcasts.id, id),
        eq(workflowBroadcasts.resumeToken, token),
      ),
    );

export const markBroadcastFailed = async (db: dbClient, id: number) => {
  await db.transaction(async (tx) => {
    const [updated] = await tx
      .update(workflowBroadcasts)
      .set({ status: "failed" })
      .where(
        and(
          eq(workflowBroadcasts.id, id),
          isNull(workflowBroadcasts.deletedAt),
          isNull(workflowBroadcasts.matchedCount),
          inArray(workflowBroadcasts.status, ["pending", "paused"]),
        ),
      )
      .returning({ id: workflowBroadcasts.id });
    if (updated)
      await cancelPendingStepsForBroadcast(tx, id, "Broadcast failed");
  });
};

const broadcastRunIds = (db: Pick<dbClient, "select">, broadcastId: number) =>
  db
    .select({ id: workflowRuns.id })
    .from(workflowRuns)
    .where(eq(workflowRuns.broadcastId, broadcastId));

export const listPendingStepsForBroadcast = async (
  db: dbClient,
  broadcastId: number,
) => {
  return await db
    .select({
      id: workflowRunSteps.id,
      bullJobId: workflowRunSteps.bullJobId,
      scheduledAt: workflowRunSteps.scheduledAt,
    })
    .from(workflowRunSteps)
    .innerJoin(workflowRuns, eq(workflowRunSteps.runId, workflowRuns.id))
    .where(
      and(
        eq(workflowRuns.broadcastId, broadcastId),
        eq(workflowRunSteps.status, "pending"),
      ),
    );
};

export const getRunForSubscriber = async (
  db: dbClient,
  broadcastId: number,
  subscriberId: number,
) => {
  const [row] = await db
    .select({ id: workflowRuns.id })
    .from(workflowRuns)
    .where(
      and(
        eq(workflowRuns.broadcastId, broadcastId),
        eq(workflowRuns.subscriberId, subscriberId),
      ),
    )
    .limit(1);
  return row;
};

const completeRunIfNoPendingSteps = (
  tx: Pick<dbClient, "update">,
  runId: number,
) =>
  tx
    .update(workflowRuns)
    .set({ status: "completed", completedAt: new Date() })
    .where(
      and(
        eq(workflowRuns.id, runId),
        eq(workflowRuns.status, "active"),
        sql`NOT EXISTS (SELECT 1 FROM workflow_run_steps WHERE "runId" = ${runId} AND status = 'pending')`,
      ),
    );

// Take the parent lock before examining runs, in the same order as setup
// and cancellation. A recipient counts either as a run or a setup failure.
export async function recordSetupFailure(
  db: dbClient,
  broadcastId: number,
  subscriberId: number,
) {
  await db.transaction(async (tx) => {
    const [active] = await tx
      .select({ id: workflowBroadcasts.id })
      .from(workflowBroadcasts)
      .where(
        and(
          eq(workflowBroadcasts.id, broadcastId),
          isNull(workflowBroadcasts.deletedAt),
          inArray(workflowBroadcasts.status, ["pending", "queued", "paused"]),
        ),
      )
      .for("update");
    if (!active) return;
    const run = await tx.query.workflowRuns.findFirst({
      columns: { id: true },
      where: and(
        eq(workflowRuns.broadcastId, broadcastId),
        eq(workflowRuns.subscriberId, subscriberId),
      ),
    });
    if (run) {
      // Setup can fail after committing the run but before queueing its steps.
      await tx
        .update(workflowRunSteps)
        .set({
          status: "failed",
          errorMessage: "Broadcast setup failed",
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(workflowRunSteps.runId, run.id),
            eq(workflowRunSteps.status, "pending"),
            isNull(workflowRunSteps.bullJobId),
            isNull(workflowRunSteps.deliveryToken),
          ),
        );
      await completeRunIfNoPendingSteps(tx, run.id);
      return;
    }
    const [failure] = await tx
      .insert(broadcastSetupFailures)
      .values({ broadcastId, subscriberId })
      .onConflictDoNothing()
      .returning();
    if (failure)
      await tx
        .update(workflowBroadcasts)
        .set({
          setupFailedCount: sql`${workflowBroadcasts.setupFailedCount}+1`,
        })
        .where(eq(workflowBroadcasts.id, broadcastId));
  });
}

export const countRunsForBroadcast = async (
  db: dbClient,
  broadcastId: number,
) => {
  const [row] = await db
    .select({ count: count() })
    .from(workflowRuns)
    .where(eq(workflowRuns.broadcastId, broadcastId));
  return row?.count ?? 0;
};

export const cancelPendingStepsForBroadcast = async (
  db: Pick<dbClient, "select" | "update">,
  broadcastId: number,
  reason: string,
) => {
  const runIds = broadcastRunIds(db, broadcastId);

  await db
    .update(workflowRunSteps)
    .set({ status: "cancelled", errorMessage: reason, updatedAt: new Date() })
    .where(
      and(
        inArray(workflowRunSteps.runId, runIds),
        eq(workflowRunSteps.status, "pending"),
      ),
    );

  await db
    .update(workflowRuns)
    .set({ status: "cancelled", completedAt: new Date() })
    .where(
      and(
        eq(workflowRuns.broadcastId, broadcastId),
        eq(workflowRuns.status, "active"),
      ),
    );
};

// Lock the broadcast before the step, matching pause/resume and cancellation.
// The claim commits before any provider I/O. A pause that wins the lock parks
// the job, while a claim that wins is already in flight.
export const beginDelivery = (db: dbClient, runStepId: number) =>
  db.transaction(async (tx) => {
    const [parent] = await tx
      .select({
        status: workflowBroadcasts.status,
        deletedAt: workflowBroadcasts.deletedAt,
      })
      .from(workflowBroadcasts)
      .innerJoin(
        workflowRuns,
        eq(workflowRuns.broadcastId, workflowBroadcasts.id),
      )
      .innerJoin(workflowRunSteps, eq(workflowRunSteps.runId, workflowRuns.id))
      .where(eq(workflowRunSteps.id, runStepId))
      .for("share", { of: workflowBroadcasts });
    if (
      !parent ||
      parent.deletedAt ||
      !["pending", "queued", "paused"].includes(parent.status)
    )
      return { state: "stop" } as const;
    if (parent.status === "paused") return { state: "hold" } as const;
    const [step] = await tx
      .select({
        runId: workflowRunSteps.runId,
        scheduledAt: workflowRunSteps.scheduledAt,
        deliveryStartedAt: workflowRunSteps.deliveryStartedAt,
        expired: sql<boolean>`${workflowRunSteps.deliveryStartedAt} <= now() - interval '10 minutes'`,
      })
      .from(workflowRunSteps)
      .where(
        and(
          eq(workflowRunSteps.id, runStepId),
          eq(workflowRunSteps.status, "pending"),
        ),
      )
      .for("update");
    if (!step) return { state: "stop" } as const;
    if (step.deliveryStartedAt) {
      if (!step.expired) return { state: "busy" } as const;
      // A stalled worker may already have handed off the message. Do not send it twice.
      await tx
        .update(workflowRunSteps)
        .set({
          status: "failed",
          errorMessage: "Delivery outcome unknown after worker timeout",
          deliveryToken: null,
          deliveryStartedAt: null,
          updatedAt: new Date(),
        })
        .where(eq(workflowRunSteps.id, runStepId));
      await completeRunIfNoPendingSteps(tx, step.runId);
      return { state: "stop" } as const;
    }
    if (step.scheduledAt.getTime() > Date.now() + 1000)
      return { state: "scheduled", scheduledAt: step.scheduledAt } as const;
    const token = generateUID();
    await tx
      .update(workflowRunSteps)
      .set({ deliveryStartedAt: sql`now()`, deliveryToken: token })
      .where(eq(workflowRunSteps.id, runStepId));
    return { state: "send", token } as const;
  });

const ownedDelivery = (runStepId: number, token: string) =>
  and(
    eq(workflowRunSteps.id, runStepId),
    eq(workflowRunSteps.deliveryToken, token),
  );
export const refreshDelivery = (
  db: dbClient,
  runStepId: number,
  token: string,
) =>
  db
    .update(workflowRunSteps)
    .set({ deliveryStartedAt: sql`now()` })
    .where(ownedDelivery(runStepId, token));
export const finishDelivery = (
  db: dbClient,
  runStepId: number,
  token: string,
) =>
  db
    .update(workflowRunSteps)
    .set({ deliveryStartedAt: null, deliveryToken: null })
    .where(ownedDelivery(runStepId, token));

// Retry only the database write after provider acceptance. A stale receipt
// cannot release a different worker's claim or overwrite a later bounce.
export const saveAcceptedDelivery = (
  db: dbClient,
  runStepId: number,
  receipt: {
    token: string;
    providerMessageId?: string;
    sentAt: string;
    content?: SentEmailContent;
  },
) =>
  db.transaction(async (tx) => {
    const [step] = await tx
      .update(workflowRunSteps)
      .set({
        status: "sent",
        sentAt: new Date(receipt.sentAt),
        providerMessageId: receipt.providerMessageId,
        errorMessage: null,
        updatedAt: new Date(),
        deliveryToken: null,
        deliveryStartedAt: null,
      })
      .where(
        and(
          ownedDelivery(runStepId, receipt.token),
          inArray(workflowRunSteps.status, ["pending", "sent", "cancelled"]),
        ),
      )
      .returning({ runId: workflowRunSteps.runId });
    if (step && receipt.content)
      await tx
        .insert(sentEmails)
        .values({ runStepId, ...receipt.content })
        .onConflictDoNothing();
    if (step) await completeRunIfNoPendingSteps(tx, step.runId);
  });

export const getEnvironmentBroadcastByPublicId = (
  db: dbClient,
  environmentId: number,
  publicId: string,
) =>
  db.query.workflowBroadcasts.findFirst({
    where: and(
      eq(workflowBroadcasts.environmentId, environmentId),
      isNull(workflowBroadcasts.deletedAt),
      eq(workflowBroadcasts.publicId, publicId),
    ),
  });

const allRunsCreated = sql<boolean>`(${workflowBroadcasts.matchedCount} IS NOT NULL AND
          (SELECT count(*) FROM workflow_runs r WHERE r."broadcastId" = ${workflowBroadcasts.id}) + ${workflowBroadcasts.setupFailedCount} >= ${workflowBroadcasts.matchedCount})`;
// Expire orphaned markers after a worker crash. Pending jobs always block deletion.
const noPendingSteps = sql<boolean>`NOT EXISTS (SELECT 1 FROM workflow_runs r JOIN workflow_run_steps s ON s."runId" = r.id
        WHERE r."broadcastId" = ${workflowBroadcasts.id} AND (s.status = 'pending'
          OR s."deliveryStartedAt" > now() - interval '10 minutes'))`;

export const listEnvironmentBroadcasts = (
  db: dbClient,
  environmentId: number,
  opts: { limit: number; offset: number; q?: string },
) =>
  db
    .select({
      broadcast: workflowBroadcasts,
      workflowName: workflows.name,
      completed: sql<boolean>`CASE WHEN ${workflowBroadcasts.status} = 'queued' THEN ${allRunsCreated} AND ${noPendingSteps} ELSE false END`,
    })
    .from(workflowBroadcasts)
    .innerJoin(workflows, eq(workflows.id, workflowBroadcasts.workflowId))
    .where(
      and(
        eq(workflowBroadcasts.environmentId, environmentId),
        isNull(workflowBroadcasts.deletedAt),

        opts.q
          ? sql`strpos(lower(${workflows.name}), lower(${opts.q})) > 0`
          : undefined,
      ),
    )
    .orderBy(desc(workflowBroadcasts.createdAt), desc(workflowBroadcasts.id))
    .limit(opts.limit)
    .offset(opts.offset);

export const getBroadcastStepCounts = async (
  db: dbClient,
  broadcastId: number,
) => {
  const rows = await db
    .select({ status: workflowRunSteps.status, count: count() })
    .from(workflowRunSteps)
    .innerJoin(workflowRuns, eq(workflowRunSteps.runId, workflowRuns.id))
    .where(eq(workflowRuns.broadcastId, broadcastId))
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

export const getBroadcastBounceBreakdown = async (
  db: dbClient,
  broadcastId: number,
) => {
  const rows = await db
    .select({ bounceType: workflowRunSteps.bounceType, count: count() })
    .from(workflowRunSteps)
    .innerJoin(workflowRuns, eq(workflowRunSteps.runId, workflowRuns.id))
    .where(
      and(
        eq(workflowRuns.broadcastId, broadcastId),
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

interface CampaignContent {
  name: string;
  audience: Record<string, unknown>;
  sendOverMs: number | null;
  email: {
    subject: string;
    body: string;
    layout: string;
    previewText?: string;
  };
  fromName?: string;
  replyTo?: string;
}

export const createCampaign = (
  db: dbClient,
  environmentId: number,
  userId: number | null,
  content: CampaignContent,
  subscriberIds?: number[],
  idempotencyKey?: string,
) =>
  db.transaction(async (tx) => {
    const publicId = generateUID();
    const [workflow] = await tx
      .insert(workflows)
      .values({
        publicId: generateUID(),
        key: `broadcast-${publicId}`,
        type: "broadcast",
        name: content.name,
        environmentId,
        createdBy: userId,
        channels: {
          email: { fromName: content.fromName, replyTo: content.replyTo },
        },
      })
      .returning();
    if (!workflow) throw new Error("Could not create broadcast workflow");
    await tx.insert(workflowSteps).values({
      workflowId: workflow.id,
      publicId: generateUID(),
      stepOrder: 0,
      type: "email",
      config: content.email,
    });
    const [row] = await tx
      .insert(workflowBroadcasts)
      .values({
        publicId,
        revision: 1,
        environmentId,
        workflowId: workflow.id,
        audienceQuery: content.audience,
        sendOverMs: content.sendOverMs,
        createdBy: userId,
        status: subscriberIds ? "pending" : "draft",
        idempotencyKey,
      })
      .returning();
    if (!row) throw new Error("Could not create broadcast");
    if (subscriberIds)
      await holdAudience(tx, environmentId, row.id, subscriberIds);
    if (subscriberIds)
      await tx
        .insert(broadcastDispatches)
        .values({ broadcastId: row.id, subscriberIds });
    return row;
  });

export function findInitialDraft(
  db: dbClient,
  environmentId: number,
  userId: number | null,
  key: string,
) {
  return db.query.workflowBroadcasts.findFirst({
    columns: { publicId: true },
    where: and(
      eq(workflowBroadcasts.environmentId, environmentId),
      eq(workflowBroadcasts.idempotencyKey, key),
      userId === null
        ? isNull(workflowBroadcasts.createdBy)
        : eq(workflowBroadcasts.createdBy, userId),
      eq(workflowBroadcasts.status, "draft"),
      eq(workflowBroadcasts.revision, 1),
      isNull(workflowBroadcasts.deletedAt),
    ),
  });
}

export async function getCampaign(
  db: dbClient,
  environmentId: number,
  publicId: string,
) {
  const [row] = await db
    .select({
      broadcast: workflowBroadcasts,
      name: workflows.name,
      channels: workflows.channels,
      config: workflowSteps.config,
      stepType: workflowSteps.type,
    })
    .from(workflowBroadcasts)
    .innerJoin(workflows, eq(workflowBroadcasts.workflowId, workflows.id))
    .leftJoin(
      workflowSteps,
      and(
        eq(workflowSteps.workflowId, workflows.id),
        eq(workflowSteps.stepOrder, 0),
      ),
    )
    .where(
      and(
        eq(workflowBroadcasts.environmentId, environmentId),
        eq(workflowBroadcasts.publicId, publicId),
        isNull(workflowBroadcasts.deletedAt),
      ),
    );
  return row;
}

type Broadcast = typeof workflowBroadcasts.$inferSelect;
const unchanged = (row: Broadcast) =>
  and(
    eq(workflowBroadcasts.id, row.id),
    isNull(workflowBroadcasts.deletedAt),
    eq(workflowBroadcasts.status, row.status),
    eq(workflowBroadcasts.revision, row.revision),
  );

export const editDraft = (
  db: dbClient,
  row: Broadcast,
  content: CampaignContent,
  userId: number | null,
) =>
  db.transaction(async (tx) => {
    const [updated] = await tx
      .update(workflowBroadcasts)
      .set({
        audienceQuery: content.audience,
        sendOverMs: content.sendOverMs,
        revision: row.revision + 1,
        updatedAt: new Date(),
      })
      .where(and(unchanged(row), eq(workflowBroadcasts.status, "draft")))
      .returning();
    if (!updated) return false;
    await tx
      .update(workflows)
      .set({
        name: content.name,
        updatedBy: userId,
        updatedAt: new Date(),
        channels: {
          email: { fromName: content.fromName, replyTo: content.replyTo },
        },
      })
      .where(eq(workflows.id, row.workflowId));
    await tx
      .update(workflowSteps)
      .set({ config: content.email, updatedAt: new Date() })
      .where(eq(workflowSteps.workflowId, row.workflowId));
    return true;
  });

export const sendDraft = (
  db: dbClient,
  row: Broadcast,
  subscriberIds: number[],
) =>
  db.transaction(async (tx) => {
    const [updated] = await tx
      .update(workflowBroadcasts)
      .set({ status: "pending", updatedAt: new Date() })
      .where(and(unchanged(row), eq(workflowBroadcasts.status, "draft")))
      .returning();
    if (!updated) return false;
    await holdAudience(tx, row.environmentId, row.id, subscriberIds);
    await tx
      .insert(broadcastDispatches)
      .values({ broadcastId: row.id, subscriberIds });
    return true;
  });

export const getDispatchAudience = async (db: dbClient, broadcastId: number) =>
  (
    await db.query.broadcastDispatches.findFirst({
      where: eq(broadcastDispatches.broadcastId, broadcastId),
    })
  )?.subscriberIds;

export const pendingDispatches = (db: dbClient, after = 0) =>
  db
    .select({ id: broadcastDispatches.broadcastId })
    .from(broadcastDispatches)
    .innerJoin(
      workflowBroadcasts,
      eq(workflowBroadcasts.id, broadcastDispatches.broadcastId),
    )
    .where(
      and(
        gt(broadcastDispatches.broadcastId, after),
        isNull(workflowBroadcasts.matchedCount),
        or(
          isNull(broadcastDispatches.enqueuedAt),
          sql`${broadcastDispatches.enqueuedAt} < now() - interval '2 minutes'`,
        ),
        isNull(workflowBroadcasts.deletedAt),
        inArray(workflowBroadcasts.status, ["pending", "paused"]),
      ),
    )
    .orderBy(broadcastDispatches.broadcastId)
    .limit(100);

export const recordEnqueued = (db: dbClient, id: number) =>
  db
    .update(broadcastDispatches)
    .set({ enqueuedAt: sql`now()` })
    .where(eq(broadcastDispatches.broadcastId, id));

export async function deleteCampaign(
  db: dbClient,
  row: Broadcast,
  userId: number | null,
) {
  const [deleted] = await db
    .update(workflowBroadcasts)
    .set({ deletedAt: new Date(), deletedBy: userId })
    .where(
      and(
        unchanged(row),
        inArray(workflowBroadcasts.status, [
          "draft",
          "queued",
          "cancelled",
          "failed",
        ]),
        sql`(${workflowBroadcasts.status} <> 'queued' OR ${allRunsCreated})`,
        noPendingSteps,
      ),
    )
    .returning({ id: workflowBroadcasts.id });
  return Boolean(deleted);
}
