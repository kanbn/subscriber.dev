import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";

import type { dbClient } from "@subscriber.dev/db/client";
import {
  lists,
  listSubscriptionEvents,
  removedSubscriberTags,
  sentEmails,
  subscriberPreferences,
  subscriberTags,
  workflowBroadcasts,
  workflowRuns,
  workflowRunSteps,
  workflows,
} from "@subscriber.dev/db/schema";

interface ActivityRow extends Record<string, unknown> {
  type:
    | "email_sent"
    | "email_bounced"
    | "workflow_started"
    | "workflow_completed"
    | "workflow_cancelled"
    | "email_enabled"
    | "email_disabled"
    | "list_subscribed"
    | "list_unsubscribed"
    | "tag_added"
    | "tag_removed";
  occurredAtMs: number;
  emailPublicId: string | null;
  encryptedSubject: string | null;
  bounceType: "hard" | "soft" | null;
  sourcePublicId: string | null;
  sourceName: string | null;
  broadcast: boolean | null;
  tag: string | null;
}

// Page across sources in PostgreSQL. Keep run history when its definition is archived.
// The initial preference is a default, not proof of a change in consent.
export async function listSubscriberActivity(
  db: dbClient,
  environmentId: number,
  subscriberId: number,
  limit: number,
  offset: number,
) {
  const result = await db.execute<ActivityRow>(sql`
  with runs as (
    select r.id,r."triggeredAt",r."completedAt",r.status,w.name,
      case when r."broadcastId" is not null or w.type='broadcast' then b."publicId"
        when w."deletedAt" is null then w."publicId" end as "sourcePublicId",
      (r."broadcastId" is not null or w.type='broadcast') as broadcast
    from ${workflowRuns} r join ${workflows} w on w.id=r."workflowId"
    left join ${workflowBroadcasts} b on b.id=r."broadcastId" and b."workflowId"=w.id
      and b."environmentId"=r."environmentId" and b."deletedAt" is null
    where r."environmentId"=${environmentId} and w."environmentId"=${environmentId}
      and r."subscriberId"=${subscriberId}
  ), preferences as (
    select id,email,"createdAt",lag(email) over(order by version,id) as previous
    from ${subscriberPreferences} where "subscriberId"=${subscriberId}
  ), events as (
    select event.type,event."occurredAt",s.id as tie,
      s."publicId" as "emailPublicId",e."encryptedSubject",case when event.type='email_bounced' then s."bounceType" end as "bounceType",
      r.name as "sourceName",r."sourcePublicId",r.broadcast,null::text as tag
    from runs r join ${workflowRunSteps} s on s."runId"=r.id
      left join ${sentEmails} e on e."runStepId"=s.id
    cross join lateral (values ('email_sent',s."sentAt"),('email_bounced',case when s.status='bounced' then s."updatedAt" end)) event(type,"occurredAt")
    where event."occurredAt" is not null and s.type='email' and s.status in ('sent','bounced') and s."sentAt" is not null
    union all
    select 'workflow_started',"triggeredAt",id,null,null,null,name,"sourcePublicId",false,null from runs where not broadcast
    union all
    select case when status='cancelled' then 'workflow_cancelled' else 'workflow_completed' end,
      "completedAt",id,null,null,null,name,"sourcePublicId",false,null from runs
      where not broadcast and status in ('completed','cancelled') and "completedAt" is not null
    union all
    select case when email then 'email_enabled' else 'email_disabled' end,
      "createdAt",id,null,null,null,null,null,null,null from preferences where previous<>email
    union all
    select case when c.subscribed then 'list_subscribed' else 'list_unsubscribed' end,
      c."createdAt" at time zone 'UTC',c.id,null,null,null,l.name,case when l."archivedAt" is null then l."publicId" end,null,null
    from ${listSubscriptionEvents} c join ${lists} l on l.id=c."listId"
    where c."subscriberId"=${subscriberId} and l."environmentId"=${environmentId} and c.channel='email'
    union all
    select 'tag_added',"createdAt",id,null,null,null,null,null,null,tag from ${subscriberTags}
      where "subscriberId"=${subscriberId} and "environmentId"=${environmentId}
    union all
    select 'tag_added',"addedAt",-id,null,null,null,null,null,null,tag from ${removedSubscriberTags}
      where "subscriberId"=${subscriberId}
    union all
    select 'tag_removed',"removedAt",id,null,null,null,null,null,null,tag from ${removedSubscriberTags}
      where "subscriberId"=${subscriberId}
  )
  select type,(extract(epoch from "occurredAt")*1000)::double precision as "occurredAtMs","emailPublicId","encryptedSubject","bounceType","sourceName","sourcePublicId",broadcast,tag
    from events order by "occurredAt" desc,type,tie desc limit ${limit} offset ${offset}
 `);
  return result.rows;
}

export async function getSubscriberEmail(
  db: dbClient,
  environmentId: number,
  subscriberId: number,
  emailPublicId: string,
) {
  const [email] = await db
    .select({
      publicId: workflowRunSteps.publicId,
      sentAt: workflowRunSteps.sentAt,
      encryptedSubject: sentEmails.encryptedSubject,
      encryptedHtml: sentEmails.encryptedHtml,
      encryptedRecipient: sentEmails.encryptedRecipient,
    })
    .from(sentEmails)
    .innerJoin(workflowRunSteps, eq(workflowRunSteps.id, sentEmails.runStepId))
    .innerJoin(workflowRuns, eq(workflowRuns.id, workflowRunSteps.runId))
    .where(
      and(
        eq(workflowRuns.environmentId, environmentId),
        eq(workflowRuns.subscriberId, subscriberId),
        eq(workflowRunSteps.type, "email"),
        eq(workflowRunSteps.publicId, emailPublicId),
        isNotNull(workflowRunSteps.sentAt),
        inArray(workflowRunSteps.status, ["sent", "bounced"]),
      ),
    );
  return email;
}
