import { and, count, eq, gte, inArray, lt, or, sql } from "drizzle-orm";

import type { dbClient } from "@subscriber.dev/db/client";
import {
  environments,
  listSubscriptionEvents,
  subscriberPreferences,
  subscribers,
  workflowRuns,
  workflowRunSteps,
} from "@subscriber.dev/db/schema";

export const getEnvironmentStepCounts = async (
  db: dbClient,
  environmentId: number,
) => {
  const rows = await db
    .select({ status: workflowRunSteps.status, count: count() })
    .from(workflowRunSteps)
    .innerJoin(workflowRuns, eq(workflowRunSteps.runId, workflowRuns.id))
    .where(eq(workflowRuns.environmentId, environmentId))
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

export const getEnvironmentBounceBreakdown = async (
  db: dbClient,
  environmentId: number,
) => {
  const rows = await db
    .select({ bounceType: workflowRunSteps.bounceType, count: count() })
    .from(workflowRunSteps)
    .innerJoin(workflowRuns, eq(workflowRunSteps.runId, workflowRuns.id))
    .where(
      and(
        eq(workflowRuns.environmentId, environmentId),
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

// A bounce replaces the sent status. Attribute it to the original send day.
// Failed and skipped steps have no sentAt, so use their final status change.
export async function getDailySendOutcomes(
  db: dbClient,
  environmentId: number,
  period: { start: Date; end: Date; previousStart: Date; previousEnd: Date },
  channel: "email" | "webhook",
) {
  const steps = workflowRunSteps;
  const occurred = sql`coalesce(${steps.sentAt}, ${steps.updatedAt})`;
  const day = sql<string>`to_char(${occurred}, 'YYYY-MM-DD')`;
  return db
    .select({ day, status: steps.status, total: count() })
    .from(steps)
    .innerJoin(workflowRuns, eq(steps.runId, workflowRuns.id))
    .where(
      and(
        eq(workflowRuns.environmentId, environmentId),
        eq(steps.type, channel),
        inArray(steps.status, ["sent", "failed", "skipped", "bounced"]),
        or(
          and(
            gte(occurred, period.start.toISOString()),
            lt(occurred, period.end.toISOString()),
          ),
          and(
            eq(steps.status, "sent"),
            gte(occurred, period.previousStart.toISOString()),
            lt(occurred, period.previousEnd.toISOString()),
          ),
        ),
      ),
    )
    .groupBy(day, steps.status);
}

export async function getUnsubscribeTrackingStart(
  db: dbClient,
  environmentId: number,
) {
  const [row] = await db
    .select({ startedAt: environments.unsubscribeTrackingStartedAt })
    .from(environments)
    .where(eq(environments.id, environmentId));
  return row?.startedAt ?? null;
}

// Count confirmed actions only. Imports, manual edits and hard bounces also disable email.
export async function getDailyUnsubscribes(
  db: dbClient,
  environmentId: number,
  start: Date,
  end: Date,
) {
  const changes = await db.execute<{ day: string; total: number }>(sql`
  select to_char(changed, 'YYYY-MM-DD') as day,count(distinct person)::int as total
  from (
    select p."createdAt" changed,p."subscriberId" person from ${subscriberPreferences} p
    join ${subscribers} s on s.id=p."subscriberId" where s."environmentId"=${environmentId}
    and p."fromUnsubscribeLink" and p."createdAt">=${start} and p."createdAt"<${end}
    union all
    select e."createdAt" at time zone 'UTC',e."subscriberId" from ${listSubscriptionEvents} e
    join ${subscribers} s on s.id=e."subscriberId" where s."environmentId"=${environmentId}
    and e.channel='email' and e.source in ('preferences','unsubscribe') and not e.subscribed
    and e."createdAt">=${start} and e."createdAt"<${end}
  ) changes group by 1`);
  return changes.rows;
}

// Keep both events for subscribers created and deleted within the window.
export function getDailySubscriberChanges(
  db: dbClient,
  environmentId: number,
  start: Date,
  end: Date,
) {
  function changes(
    at: typeof subscribers.createdAt | typeof subscribers.deletedAt,
    direction: 1 | -1,
  ) {
    const day = sql<string>`to_char(${at}, 'YYYY-MM-DD')`;
    return db
      .select({
        day,
        change: sql<number>`count(*) * ${direction}::int`.mapWith(Number),
      })
      .from(subscribers)
      .where(
        and(
          eq(subscribers.environmentId, environmentId),
          gte(at, start),
          lt(at, end),
        ),
      )
      .groupBy(day);
  }
  return changes(subscribers.createdAt, 1).unionAll(
    changes(subscribers.deletedAt, -1),
  );
}
