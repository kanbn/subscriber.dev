import { createHash } from "node:crypto";
import {
  and,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  ne,
  sql,
} from "drizzle-orm";

import type { dbClient } from "@subscriber.dev/db/client";
import type { SendingRecord } from "@subscriber.dev/db/schema";
import {
  managedAudit as a,
  workflowBroadcasts as broadcasts,
  managedCleanup as cleanup,
  subscribers as contacts,
  managedDomains as d,
  environments as e,
  broadcastSetupFailures as failures,
  managedHolds as holds,
  environmentIntegrations as i,
  lists,
  managedDeliveries as m,
  managedPlans as p,
  subscriberPreferences as prefs,
  workflowRuns as runs,
  workflowRunSteps as steps,
  listSubscriptions as subs,
  managedThrottle as throttle,
  users,
  workspaces as w,
  workspaceMembers,
} from "@subscriber.dev/db/schema";

type Tx = Parameters<Parameters<dbClient["transaction"]>[0]>[0];
type Reader = Pick<dbClient, "select">;
const month = sql`date_trunc('month',now() at time zone 'UTC') at time zone 'UTC'`;
export const freshMs = 48 * 3600 * 1000;
export function ready(row: { verifiedAt: Date | null }) {
  return !!row.verifiedAt && row.verifiedAt.getTime() > Date.now() - freshMs;
}
async function usage(db: Reader, workspaceId: number) {
  const [r] = await db
    .select({ used: count() })
    .from(m)
    .where(
      and(
        eq(m.workspaceId, workspaceId),
        gte(m.createdAt, month),
        isNull(m.rejectedAt),
      ),
    );
  return r?.used ?? 0;
}
export async function get(db: Reader, env: number) {
  const [row] = await db
    .select({ domain: d, plan: p })
    .from(d)
    .innerJoin(p, eq(d.workspaceId, p.workspaceId))
    .innerJoin(
      e,
      and(
        eq(d.environmentId, e.id),
        eq(e.workspaceId, d.workspaceId),
        isNull(e.deletedAt),
      ),
    )
    .innerJoin(w, and(eq(w.id, e.workspaceId), isNull(w.deletedAt)))
    .where(eq(d.environmentId, env));
  return row;
}
export async function status(db: Reader, env: number) {
  const row = await get(db, env);
  if (!row) return { status: "unapproved" as const };
  const { domain: r, plan } = row;
  return {
    status: plan.paused
      ? ("suspended" as const)
      : ready(r)
        ? ("active" as const)
        : r.fromEmail
          ? ("pending" as const)
          : ("approved" as const),
    domain: r.domain,
    fromEmail: r.fromEmail,
    fromName: r.fromName,
    replyTo: r.replyTo,
    records: r.records ?? [],
    dmarc: r.dmarc,
    checkedAt: r.checkedAt?.toISOString() ?? null,
    checkFailed: !!r.checkErrorAt,
    reserved: await held(db, r.workspaceId),
    monthlyLimit: plan.monthlyLimit,
    used: await usage(db, r.workspaceId),
  };
}

type Action =
  | { action: "enable"; environment: string; domain: string; limit: number }
  | { action: "set-limit"; limit: number }
  | { action: "suspend" | "resume" | "usage" }
  | { action: "release"; environment: string };
export async function operate(
  db: dbClient,
  workspace: string,
  actor: string,
  input: Action,
) {
  return db.transaction(async (tx) => {
    const [ws] = await tx
      .select({ id: w.id })
      .from(w)
      .where(and(eq(w.publicId, workspace), isNull(w.deletedAt)))
      .for("update");
    if (!ws) throw new Error("Unknown workspace");
    const workspaceId = ws.id;
    if (
      "limit" in input &&
      (!Number.isSafeInteger(input.limit) ||
        input.limit < 1 ||
        input.limit > 10000000)
    )
      throw new Error("Invalid allowance");
    if (input.action === "enable")
      await tx
        .insert(p)
        .values({ workspaceId, monthlyLimit: input.limit })
        .onConflictDoNothing();
    const [plan] = await tx
      .select()
      .from(p)
      .where(eq(p.workspaceId, workspaceId))
      .for("update");
    if (!plan) throw new Error("Workspace has no managed plan");
    if (input.action === "usage")
      return {
        used: await usage(tx, workspaceId),
        reserved: await held(tx, workspaceId),
        monthlyLimit: plan.monthlyLimit,
        paused: plan.paused,
      };
    if (input.action === "enable" || input.action === "release") {
      const [env] = await tx
        .select()
        .from(e)
        .where(
          and(
            eq(e.workspaceId, workspaceId),
            eq(e.publicId, input.environment),
            isNull(e.deletedAt),
          ),
        );
      if (!env) throw new Error("Unknown environment in this workspace");
      if (input.action === "enable") {
        if (plan.monthlyLimit !== input.limit)
          throw new Error("Use set-limit to change the shared allowance");
        await tx
          .insert(d)
          .values({ workspaceId, environmentId: env.id, domain: input.domain });
        // Check after claiming the unique domain so concurrent releases are visible.
        const [pending] = await tx
          .select({ id: cleanup.id })
          .from(cleanup)
          .where(
            and(eq(cleanup.domain, input.domain), isNull(cleanup.completedAt)),
          )
          .limit(1);
        if (pending) throw new Error("Domain cleanup is still pending");
      } else {
        if (!plan.paused) throw new Error("Suspend before releasing a domain");
        await enqueueCleanup(tx, workspaceId, workspace, actor, env.id);
        await tx
          .delete(holds)
          .where(
            inArray(
              holds.broadcastId,
              tx
                .select({ id: broadcasts.id })
                .from(broadcasts)
                .where(eq(broadcasts.environmentId, env.id)),
            ),
          );
        await tx
          .delete(i)
          .where(and(eq(i.environmentId, env.id), eq(i.type, "managed")));
        await tx.delete(d).where(eq(d.environmentId, env.id));
      }
    } else
      await tx
        .update(p)
        .set({
          ...(input.action === "set-limit"
            ? { monthlyLimit: input.limit }
            : { paused: input.action === "suspend" ? "support" : null }),
          updatedAt: new Date(),
        })
        .where(eq(p.workspaceId, workspaceId));
    await tx.insert(a).values({
      workspaceId,
      actor,
      action: input.action,
      detail: JSON.stringify(input),
    });
    return { workspace, action: input.action };
  });
}
async function locked(tx: Tx, env: number) {
  const [row] = await tx
    .select({ domain: d, plan: p })
    .from(d)
    .innerJoin(p, eq(d.workspaceId, p.workspaceId))
    .where(eq(d.environmentId, env))
    .for("update", { of: p });
  if (!row || row.plan.paused) return;
  return get(tx, env);
}
export async function sender(
  db: dbClient,
  env: number,
  userId: number,
  input: { fromEmail: string; fromName: string | null; replyTo: string | null },
) {
  return db.transaction(async (tx) => {
    const row = await locked(tx, env);
    if (
      !row ||
      row.plan.paused ||
      input.fromEmail.split("@")[1] !== row.domain.domain
    )
      return false;
    const [admin] = await tx
      .select({ actor: users.publicId })
      .from(workspaceMembers)
      .innerJoin(users, eq(users.id, workspaceMembers.userId))
      .where(
        and(
          eq(workspaceMembers.workspaceId, row.plan.workspaceId),
          eq(workspaceMembers.userId, userId),
          eq(workspaceMembers.role, "admin"),
          isNull(workspaceMembers.deletedAt),
        ),
      )
      .for("share", { of: workspaceMembers });
    if (!admin) return false;
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${"provider:" + env},0))`,
    );
    const [other] = await tx
      .select({ id: i.id })
      .from(i)
      .where(
        and(
          eq(i.environmentId, env),
          ne(i.type, "stripe"),
          ne(i.type, "managed"),
        ),
      );
    if (other) return false;
    const now = new Date();
    await tx
      .update(d)
      .set({ ...input, updatedAt: now })
      .where(eq(d.id, row.domain.id));
    const config = ready(row.domain) ? input : {};
    await tx
      .insert(i)
      .values({ environmentId: env, type: "managed", priority: 0, config })
      .onConflictDoUpdate({
        target: [i.environmentId, i.type],
        set: { config, updatedAt: now },
      });
    await tx.insert(a).values({
      workspaceId: row.plan.workspaceId,
      actor: admin.actor,
      action: "sender",
      detail: input.fromEmail,
    });
    return true;
  });
}
export async function checked(
  db: dbClient,
  env: number,
  grant: string,
  records: SendingRecord[],
  dmarc: string,
  verified: boolean,
) {
  return db.transaction(async (tx) => {
    const row = await locked(tx, env);
    if (row?.domain.publicId !== grant || !row.domain.fromEmail) return false;
    const { fromEmail, fromName, replyTo } = row.domain;
    const now = new Date();
    await tx
      .update(d)
      .set({
        records,
        dmarc,
        verifiedAt: verified ? now : null,
        checkedAt: now,
        checkErrorAt: null,
        updatedAt: now,
      })
      .where(eq(d.publicId, grant));
    await tx
      .update(i)
      .set({
        config: verified ? { fromEmail, fromName, replyTo } : {},
        updatedAt: now,
      })
      .where(and(eq(i.environmentId, env), eq(i.type, "managed")));
    return true;
  });
}
export async function checkFailed(db: dbClient, grant: string) {
  // Avoid starving other pending domains when the provider repeatedly fails for a single identity.
  await db
    .update(d)
    .set({ checkErrorAt: new Date() })
    .where(eq(d.publicId, grant));
}
export function due(db: dbClient) {
  return db
    .select({ environmentId: d.environmentId })
    .from(d)
    .innerJoin(e, and(eq(e.id, d.environmentId), isNull(e.deletedAt)))
    .innerJoin(w, and(eq(w.id, d.workspaceId), isNull(w.deletedAt)))
    .innerJoin(p, eq(d.workspaceId, p.workspaceId))
    .where(
      and(
        isNull(p.paused),
        sql`${d.fromEmail} is not null`,
        sql`coalesce(${d.checkErrorAt},${d.checkedAt},'-infinity'::timestamptz) < now()-case when ${d.verifiedAt} is null or ${d.checkErrorAt} is not null then interval '10 minutes' else interval '6 hours' end`,
      ),
    )
    .orderBy(sql`coalesce(${d.checkErrorAt},${d.checkedAt}) asc nulls first`)
    .limit(30);
}

export function recipientKey(email: string) {
  return createHash("sha256").update(email.trim().toLowerCase()).digest("hex");
}
async function contactForStep(
  tx: Tx,
  env: number,
  step: number,
  recipient: string,
) {
  const [person] = await tx
    .select({
      id: contacts.id,
      email: contacts.email,
      config: steps.configSnapshot,
    })
    .from(steps)
    .innerJoin(runs, eq(runs.id, steps.runId))
    .innerJoin(contacts, eq(contacts.id, runs.subscriberId))
    .where(
      and(
        eq(steps.id, step),
        eq(runs.environmentId, env),
        eq(contacts.environmentId, env),
        isNull(contacts.deletedAt),
      ),
    );
  if (!person?.email || recipientKey(person.email) !== recipient) return;
  const [preference] = await tx
    .select({ version: prefs.version, email: prefs.email })
    .from(prefs)
    .where(eq(prefs.subscriberId, person.id))
    .orderBy(desc(prefs.version))
    .limit(1);
  return { ...person, preference };
}
// Workers may have waited for capacity. Re-read the actual step and current consent at reservation.
async function allowed(tx: Tx, env: number, step: number, recipient: string) {
  const person = await contactForStep(tx, env, step, recipient);
  if (!person?.preference?.email || person.config.blockListEmail) return false;
  const { listId, listRevision } = person.config;
  if (listId === undefined) return true;
  if (typeof listId !== "string") return false;
  const [membership] = await tx
    .select({ revision: subs.revision })
    .from(lists)
    .innerJoin(subs, eq(lists.id, subs.listId))
    .where(
      and(
        eq(lists.environmentId, env),
        eq(lists.publicId, listId),
        isNull(lists.archivedAt),
        eq(subs.subscriberId, person.id),
        eq(subs.channel, "email"),
        eq(subs.subscribed, true),
      ),
    );
  return (
    !!membership && (!listRevision || listRevision === membership.revision)
  );
}
// One held slot per member of the frozen audience. A pending campaign carries
// its outstanding slots across month boundaries until it finishes or is cancelled.
async function held(db: Reader, workspaceId: number) {
  const [r] = await db
    .select({ n: count() })
    .from(holds)
    .innerJoin(broadcasts, eq(broadcasts.id, holds.broadcastId))
    .where(
      and(
        eq(holds.workspaceId, workspaceId),
        isNull(broadcasts.deletedAt),
        inArray(broadcasts.status, ["pending", "queued", "paused"]),
      ),
    );
  return r?.n ?? 0;
}
export async function pruneHolds(db: dbClient) {
  await db.delete(holds).where(sql`
 exists(select 1 from ${broadcasts} b where b.id=${holds.broadcastId} and (b."deletedAt" is not null or b.status in ('failed','cancelled')))
 or exists(select 1 from ${failures} f where f."broadcastId"=${holds.broadcastId} and f."subscriberId"=${holds.subscriberId})
 or exists(select 1 from ${runs} r join ${steps} s on s."runId"=r.id where r."broadcastId"=${holds.broadcastId} and r."subscriberId"=${holds.subscriberId} and s.type='email' and s.status<>'pending')`);
}
async function remaining(db: Reader, plan: typeof p.$inferSelect) {
  return Math.max(
    0,
    plan.monthlyLimit -
      (await usage(db, plan.workspaceId)) -
      (await held(db, plan.workspaceId)),
  );
}
export async function capacity(db: Reader, env: number) {
  const row = await get(db, env);
  if (!row?.domain.fromEmail) return null;
  if (row.plan.paused || !ready(row.domain)) return 0;
  return remaining(db, row.plan);
}
export class CapacityExceeded extends Error {}
export async function holdAudience(
  tx: Tx,
  env: number,
  broadcastId: number,
  ids: number[],
) {
  if (!ids.length) return;
  const row = await get(tx, env);
  if (!row?.domain.fromEmail) return;
  const current = await locked(tx, env);
  if (
    !current ||
    !ready(current.domain) ||
    ids.length > (await remaining(tx, current.plan))
  )
    throw new CapacityExceeded();
  await tx.execute(sql`insert into ${holds} ("workspaceId","broadcastId","subscriberId")
 select ${current.plan.workspaceId},${broadcastId},id from unnest(${sql.param(ids)}::bigint[]) as audience(id)`);
}
async function audienceMember(tx: Tx, step: number) {
  const [row] = await tx
    .select({ broadcastId: runs.broadcastId, subscriberId: runs.subscriberId })
    .from(steps)
    .innerJoin(runs, eq(runs.id, steps.runId))
    .where(eq(steps.id, step));
  return row?.broadcastId
    ? { broadcastId: row.broadcastId, subscriberId: row.subscriberId }
    : undefined;
}
export async function reserve(
  db: dbClient,
  env: number,
  recipient: string,
  rate: number,
  runStepId?: number,
) {
  return db.transaction(async (tx) => {
    const row = await locked(tx, env);
    if (!row || !ready(row.domain) || !row.domain.fromEmail)
      return "unavailable" as const;
    const { workspaceId, monthlyLimit } = row.plan;
    const [blocked] = await tx
      .select({ id: m.id })
      .from(m)
      .where(
        and(
          eq(m.workspaceId, workspaceId),
          eq(m.recipient, recipient),
          inArray(m.feedback, ["hard", "complaint"]),
        ),
      )
      .limit(1);
    if (blocked) return "suppressed" as const;

    const [recent] = await tx
      .select({
        n: count(),
        delay: sql<number>`ceil(extract(epoch from (min(${m.createdAt})+interval '1 second'-clock_timestamp()))*1000)::int`,
      })
      .from(m)
      .where(
        and(
          eq(m.workspaceId, workspaceId),
          gte(m.createdAt, sql`clock_timestamp()-interval '1 second'`),
        ),
      );
    if (recent && recent.n >= rate) return Math.max(10, recent.delay);
    if (
      runStepId !== undefined &&
      !(await allowed(tx, env, runStepId, recipient))
    )
      return "consent" as const;
    const member = runStepId ? await audienceMember(tx, runStepId) : undefined;
    const heldKey = member
      ? and(
          eq(holds.workspaceId, workspaceId),
          eq(holds.broadcastId, member.broadcastId),
          eq(holds.subscriberId, member.subscriberId),
        )
      : undefined;
    const own = heldKey
      ? (await tx.select({ id: holds.broadcastId }).from(holds).where(heldKey))
          .length
      : 0;
    const used = await usage(tx, workspaceId);
    if (
      used >= monthlyLimit ||
      (!own && used + (await held(tx, workspaceId)) >= monthlyLimit)
    )
      return "limit" as const;
    const [entry] = await tx
      .insert(m)
      .values({
        workspaceId,
        environmentId: env,
        recipient,
        runStepId,
        createdAt: sql`clock_timestamp()`,
      })
      .onConflictDoNothing()
      .returning({ publicId: m.publicId });
    if (!entry) return "duplicate" as const;
    if (own && heldKey) await tx.delete(holds).where(heldKey);
    return {
      reference: entry.publicId,
      domain: row.domain,
      fromEmail: row.domain.fromEmail,
    };
  });
}
export async function complete(
  db: dbClient,
  reference: string,
  result: { messageId: string } | { rejectedAt: Date },
) {
  // A definite rejection may be retried. Keep the unique step claim for all ambiguous outcomes.
  if ("messageId" in result) {
    await db.update(m).set(result).where(eq(m.publicId, reference));
    return;
  }
  await db.transaction(async (tx) => {
    const [delivery] = await tx
      .select()
      .from(m)
      .where(eq(m.publicId, reference))
      .for("update");
    if (!delivery || delivery.messageId || delivery.rejectedAt) return;
    await tx
      .select({ id: p.id })
      .from(p)
      .where(eq(p.workspaceId, delivery.workspaceId))
      .for("update");
    const member = delivery.runStepId
      ? await audienceMember(tx, delivery.runStepId)
      : undefined;
    if (member)
      await tx
        .insert(holds)
        .values({ ...member, workspaceId: delivery.workspaceId })
        .onConflictDoNothing();
    await tx
      .update(m)
      .set({ ...result, runStepId: null })
      .where(eq(m.id, delivery.id));
  });
}
export async function feedback(
  db: dbClient,
  reference: string,
  messageId: string,
  kind: "soft" | "hard" | "complaint",
  reason: string,
) {
  return db.transaction(async (tx) => {
    const [delivery] = await tx
      .select()
      .from(m)
      .where(eq(m.publicId, reference))
      .for("update");
    if (!delivery) return "unknown";
    if (delivery.messageId && delivery.messageId !== messageId)
      return "unknown";
    if (
      delivery.feedback === "complaint" ||
      delivery.feedback === kind ||
      (delivery.feedback === "hard" && kind === "soft")
    )
      return "duplicate";
    if (delivery.runStepId) {
      const [step] = await tx
        .select({ status: steps.status })
        .from(steps)
        .where(eq(steps.id, delivery.runStepId));
      if (
        step &&
        step.status !== "sent" &&
        step.status !== "bounced" &&
        Date.now() - delivery.createdAt.getTime() < 300000
      )
        return "retry";
      await tx
        .update(steps)
        .set({
          status: "bounced",
          bounceType: kind === "soft" ? "soft" : "hard",
          errorMessage: reason.slice(0, 500),
          updatedAt: new Date(),
        })
        .where(eq(steps.id, delivery.runStepId));
    }
    const { workspaceId } = delivery;
    await tx
      .select({ id: p.id })
      .from(p)
      .where(eq(p.workspaceId, workspaceId))
      .for("update");
    await tx
      .update(m)
      .set({ feedback: kind, messageId })
      .where(eq(m.id, delivery.id));
    if (kind === "soft") return "recorded";
    if (delivery.runStepId) {
      const contact = await contactForStep(
        tx,
        delivery.environmentId,
        delivery.runStepId,
        delivery.recipient,
      );
      if (contact && contact.preference?.email !== false)
        await tx.insert(prefs).values({
          subscriberId: contact.id,
          email: false,
          version: (contact.preference?.version ?? 0) + 1,
        });
    }
    const [stats] = await tx
      .select({
        hard: sql<number>`count(*) filter(where ${m.feedback}='hard')::int`,
        total: count(),
      })
      .from(m)
      .where(
        and(
          eq(m.workspaceId, workspaceId),
          isNull(m.rejectedAt),
          gte(m.createdAt, sql`now()-interval '24 hours'`),
        ),
      );
    if (
      kind === "complaint" ||
      (stats && stats.hard >= 5 && stats.hard >= stats.total * 0.05)
    ) {
      const [paused] = await tx
        .update(p)
        .set({ paused: kind, updatedAt: new Date() })
        .where(and(eq(p.workspaceId, workspaceId), isNull(p.paused)))
        .returning({ id: p.id });
      if (paused)
        await tx.insert(a).values({
          workspaceId,
          actor: "system",
          action: "suspend",
          detail: kind,
        });
    }
    return "recorded";
  });
}

export async function managementDelay(db: dbClient, scope: string) {
  const result = await db.execute<{
    delay: number;
  }>(sql`insert into ${throttle} ("scope","nextAt") values (${scope},clock_timestamp()+interval '1100 milliseconds')
 on conflict ("scope") do update set "nextAt"=greatest(clock_timestamp(),${throttle}."nextAt")+interval '1100 milliseconds'
 where ${throttle}."nextAt"<=clock_timestamp()+interval '30 seconds'
 returning greatest(0,ceil(extract(epoch from ("nextAt"-clock_timestamp()))*1000)-1100)::int as delay`);
  return result.rows[0]?.delay ?? null;
}
export async function enqueueCleanup(
  tx: Tx,
  workspaceId: number,
  workspace: string,
  actor: string,
  env?: number,
) {
  const domains = await tx
    .select({ grant: d.publicId, domain: d.domain })
    .from(d)
    .where(
      and(
        eq(d.workspaceId, workspaceId),
        env === undefined ? undefined : eq(d.environmentId, env),
      ),
    );
  // Allow any in-flight provisioning requests to drain.
  if (domains.length)
    await tx
      .insert(cleanup)
      .values(
        domains.map((row) => ({
          ...row,
          workspace,
          actor,
          retryAt: new Date(Date.now() + 600000),
        })),
      )
      .onConflictDoNothing();
}
export async function claimCleanup(db: dbClient) {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(cleanup)
      .where(and(isNull(cleanup.completedAt), sql`${cleanup.retryAt}<=now()`))
      .orderBy(cleanup.retryAt)
      .limit(1)
      .for("update", { skipLocked: true });
    if (!row) return;
    const [claimed] = await tx
      .update(cleanup)
      .set({
        attempts: row.attempts + 1,
        retryAt: new Date(Date.now() + 600000),
      })
      .where(eq(cleanup.id, row.id))
      .returning();
    return claimed;
  });
}
export async function finishCleanup(
  db: dbClient,
  job: typeof cleanup.$inferSelect,
  success: boolean,
) {
  await db
    .update(cleanup)
    .set(
      success
        ? { completedAt: new Date(), lastError: null }
        : {
            lastError: "SES cleanup failed",
            retryAt: new Date(
              Date.now() + 60000 * 2 ** Math.min(6, job.attempts),
            ),
          },
    )
    .where(
      and(
        eq(cleanup.id, job.id),
        eq(cleanup.attempts, job.attempts),
        isNull(cleanup.completedAt),
      ),
    );
}
