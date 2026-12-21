import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";

import type { dbClient } from "@subscriber.dev/db/client";
import {
  listSubscriptionEvents as events,
  listDispatches as jobs,
  lists as l,
  subscribers as p,
  subscriberPreferences as prefs,
  listSubscriptions as s,
  workflowTriggers as triggers,
  workflows,
} from "@subscriber.dev/db/schema";
import { generateUID } from "@subscriber.dev/shared/utils";

type Tx = Parameters<Parameters<dbClient["transaction"]>[0]>[0];
const active = (environmentId: number) =>
  and(eq(l.environmentId, environmentId), isNull(l.archivedAt));
const fields = {
  publicId: l.publicId,
  name: l.name,
  description: l.description,
  visible: l.visible,
};
export function all(db: dbClient, env: number) {
  return db
    .select({
      ...fields,
      subscribed:
        sql<number>`count(${p.id}) filter(where ${s.subscribed})`.mapWith(
          Number,
        ),
      unsubscribed:
        sql<number>`count(${p.id}) filter(where not ${s.subscribed})`.mapWith(
          Number,
        ),
    })
    .from(l)
    .leftJoin(s, and(eq(s.listId, l.id), eq(s.channel, "email")))
    .leftJoin(
      p,
      and(
        eq(p.id, s.subscriberId),
        eq(p.environmentId, env),
        isNull(p.deletedAt),
      ),
    )
    .where(active(env))
    .groupBy(l.id)
    .orderBy(asc(l.name));
}
export async function save(
  db: dbClient,
  env: number,
  input: { name: string; description: string; visible: boolean },
  id?: string,
) {
  const [row] = await (id
    ? db
        .update(l)
        .set(input)
        .where(and(active(env), eq(l.publicId, id)))
        .returning(fields)
    : db
        .insert(l)
        .values({ ...input, environmentId: env })
        .returning(fields));
  return row;
}
export async function archive(db: dbClient, env: number, id: string) {
  const [row] = await db
    .update(l)
    .set({ archivedAt: new Date() })
    .where(and(active(env), eq(l.publicId, id)))
    .returning({ publicId: l.publicId });
  return row;
}
export function memberIds(
  db: dbClient,
  env: number,
  listId: string,
  subscribed = true,
  revision?: string,
) {
  return db
    .select({ id: s.subscriberId })
    .from(s)
    .innerJoin(l, eq(l.id, s.listId))
    .where(
      and(
        active(env),
        eq(l.publicId, listId),
        eq(s.channel, "email"),
        eq(s.subscribed, subscribed),
        revision ? eq(s.revision, revision) : undefined,
      ),
    );
}
export async function eligible(
  db: dbClient,
  env: number,
  id: string,
  subscriberId: number,
  revision?: string,
) {
  const [row] = await db
    .select({ id: p.id })
    .from(p)
    .where(
      and(
        eq(p.id, subscriberId),
        eq(p.environmentId, env),
        isNull(p.deletedAt),
        inArray(p.id, memberIds(db, env, id, true, revision)),
      ),
    );
  return !!row;
}
export function subscriptions(
  db: dbClient,
  env: number,
  subscriberId: number,
  publicOnly = false,
) {
  return db
    .select({ ...fields, subscribed: s.subscribed, revision: s.revision })
    .from(l)
    .leftJoin(
      s,
      and(
        eq(s.listId, l.id),
        eq(s.subscriberId, subscriberId),
        eq(s.channel, "email"),
      ),
    )
    .where(and(active(env), publicOnly ? eq(l.visible, true) : undefined))
    .orderBy(asc(l.name));
}
export async function history(db: dbClient, env: number, subscriberId: number) {
  const rows = await db
    .select({
      name: l.name,
      channel: events.channel,
      subscribed: events.subscribed,
      source: events.source,
      createdAt: events.createdAt,
    })
    .from(events)
    .innerJoin(l, eq(l.id, events.listId))
    .where(and(eq(l.environmentId, env), eq(events.subscriberId, subscriberId)))
    .orderBy(desc(events.id))
    .limit(20);
  return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
}
export async function lockList(
  tx: Tx,
  env: number,
  id: string,
  visibleOnly = false,
) {
  const [row] = await tx
    .select({ id: l.id })
    .from(l)
    .where(
      and(
        active(env),
        eq(l.publicId, id),
        visibleOnly ? eq(l.visible, true) : undefined,
      ),
    )
    .for("share");
  return row;
}
export interface Change {
  subscriberId?: string;
  externalId?: string;
  subscribed: boolean;
  revision?: string;
  channel: "email";
}
export function change(
  db: dbClient,
  env: number,
  id: string,
  input: Change,
  source: "api" | "mcp" | "dashboard" | "unsubscribe" | "preferences",
) {
  return db.transaction(async (tx) => {
    const list = await lockList(tx, env, id, source === "preferences");
    if (!list) return "missing" as const;
    const [person] = await tx
      .select({ id: p.id })
      .from(p)
      .where(
        and(
          eq(p.environmentId, env),
          isNull(p.deletedAt),
          input.subscriberId
            ? eq(p.publicId, input.subscriberId)
            : eq(p.externalId, input.externalId ?? ""),
        ),
      )
      .for("update");
    if (!person) return "missing" as const;
    const { subscribed, channel } = input;
    const key = { subscriberId: person.id, listId: list.id, channel };
    const [current] = await tx
      .select({ subscribed: s.subscribed, revision: s.revision })
      .from(s)
      .where(
        and(
          eq(s.listId, list.id),
          eq(s.subscriberId, person.id),
          eq(s.channel, channel),
        ),
      );
    if (current?.subscribed === subscribed) return current;
    // A positive sync cannot reverse an opt-out. Only explicit consent with the latest revision can.
    if (
      (current && subscribed && input.revision !== current.revision) ||
      (input.revision && input.revision !== current?.revision)
    )
      return "conflict" as const;
    const revision = generateUID();
    const [event] = await tx
      .insert(events)
      .values({ ...key, publicId: revision, source, subscribed })
      .returning({ id: events.id });
    if (!event) throw new Error("Subscription event insert failed");
    await schedule(
      tx,
      env,
      event.id,
      (subscribed ? "subscribed:" : "unsubscribed:") + id,
    );
    await tx
      .insert(s)
      .values({ ...key, revision, subscribed })
      .onConflictDoUpdate({
        target: [s.listId, s.subscriberId, s.channel],
        set: { revision, subscribed },
      });
    return { revision, subscribed };
  });
}

// Imports may revoke consent. They never overwrite a previous opt-out with a positive value.
export async function enrollImported(
  tx: Tx,
  env: number,
  listId: string,
  ids: number[],
  removed: number[],
) {
  const list = await lockList(tx, env, listId);
  if (!list) return false;
  if (removed.length) {
    const revoked = await tx
      .insert(s)
      .values(
        removed.map((subscriberId) => ({
          subscriberId,
          listId: list.id,
          channel: "email",
          subscribed: false,
          revision: generateUID(),
        })),
      )
      .onConflictDoUpdate({
        target: [s.listId, s.subscriberId, s.channel],
        set: { subscribed: false, revision: sql`excluded.revision` },
        setWhere: eq(s.subscribed, true),
      })
      .returning({ subscriberId: s.subscriberId, revision: s.revision });
    if (revoked.length)
      await tx
        .insert(events)
        .values(
          revoked.map(({ subscriberId, revision }) => ({
            subscriberId,
            listId: list.id,
            channel: "email",
            publicId: revision,
            source: "csv",
            subscribed: false,
          })),
        );
  }
  if (!ids.length) return true;
  const preferences = await tx
    .selectDistinctOn([prefs.subscriberId], {
      id: prefs.subscriberId,
      email: prefs.email,
    })
    .from(prefs)
    .where(inArray(prefs.subscriberId, ids))
    .orderBy(prefs.subscriberId, desc(prefs.version));
  const allowed = preferences.filter((row) => row.email).map((row) => row.id);
  if (!allowed.length) return true;
  const added = await tx
    .insert(s)
    .values(
      allowed.map((subscriberId) => ({
        subscriberId,
        listId: list.id,
        channel: "email",
        subscribed: true,
        revision: generateUID(),
      })),
    )
    .onConflictDoNothing()
    .returning({ subscriberId: s.subscriberId, revision: s.revision });
  if (added.length)
    await tx.insert(events).values(
      added.map(({ subscriberId, revision }) => ({
        subscriberId,
        listId: list.id,
        channel: "email",
        publicId: revision,
        source: "csv",
        subscribed: true,
      })),
    );
  return true;
}

export function topics(db: dbClient, env: number) {
  return db
    .select({ publicId: l.publicId, name: l.name })
    .from(l)
    .where(active(env))
    .orderBy(l.name);
}

async function schedule(tx: Tx, env: number, eventId: number, name: string) {
  const targets = await tx
    .select({ triggerId: triggers.id })
    .from(triggers)
    .innerJoin(workflows, eq(workflows.id, triggers.workflowId))
    .where(
      and(
        eq(triggers.environmentId, env),
        eq(workflows.environmentId, env),
        eq(triggers.source, "lists"),
        eq(triggers.action, "start"),
        eq(triggers.event, name),
        eq(workflows.status, "active"),
        eq(workflows.type, "automation"),
        isNull(workflows.deletedAt),
      ),
    );
  if (targets.length)
    await tx.insert(jobs).values(targets.map((t) => ({ ...t, eventId })));
}

// Claim a batch using a short lease. Workers use a stable run key across retries.
export function claim(db: dbClient) {
  return db.transaction(async (tx) => {
    const rows = await tx
      .select({
        id: jobs.id,
        key: workflows.key,
        workflowId: workflows.id,
        environmentId: l.environmentId,
        listId: l.publicId,
        subscriberId: p.publicId,
        externalId: p.externalId,
        revision: events.publicId,
        subscribed: events.subscribed,
        channel: events.channel,
        createdAt: events.createdAt,
        enabled: sql<boolean>`${l.archivedAt} is null and ${p.deletedAt} is null and ${workflows.deletedAt} is null and ${workflows.status}='active'`,
      })
      .from(jobs)
      .innerJoin(events, eq(events.id, jobs.eventId))
      .innerJoin(l, eq(l.id, events.listId))
      .innerJoin(
        p,
        and(
          eq(p.id, events.subscriberId),
          eq(p.environmentId, l.environmentId),
        ),
      )
      .innerJoin(triggers, eq(triggers.id, jobs.triggerId))
      .innerJoin(
        workflows,
        and(
          eq(workflows.id, triggers.workflowId),
          eq(workflows.environmentId, l.environmentId),
        ),
      )
      .where(sql`${jobs.retryAt}<=now()`)
      .orderBy(jobs.retryAt, jobs.id)
      .limit(25)
      .for("update", { of: jobs, skipLocked: true });
    if (rows.length)
      await tx
        .update(jobs)
        .set({ retryAt: sql`now()+interval '1 minute'` })
        .where(
          inArray(
            jobs.id,
            rows.map((r) => r.id),
          ),
        );
    return rows;
  });
}
export async function finish(db: dbClient, id: number) {
  await db.delete(jobs).where(eq(jobs.id, id));
}

export function exportPage(
  db: dbClient,
  env: number,
  listId: string,
  after: number,
) {
  return db
    .select({
      cursor: s.id,
      email: p.email,
      externalId: p.externalId,
      name: p.name,
      subscribed: s.subscribed,
      globalEmail: sql<
        boolean | null
      >`(select "email" from ${prefs} where "subscriberId"=${p.id} order by "version" desc limit 1)`,
    })
    .from(s)
    .innerJoin(l, eq(l.id, s.listId))
    .innerJoin(p, eq(p.id, s.subscriberId))
    .where(
      and(
        active(env),
        eq(l.publicId, listId),
        eq(p.environmentId, env),
        isNull(p.deletedAt),
        eq(s.channel, "email"),
        sql`${s.id}>${after}`,
      ),
    )
    .orderBy(s.id)
    .limit(1000);
}
