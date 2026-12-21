import { and, asc, eq, sql } from "drizzle-orm";

import type { dbClient } from "@subscriber.dev/db/client";
import { environmentIntegrations } from "@subscriber.dev/db/schema";

type IntegrationDb = Pick<
  dbClient,
  "query" | "insert" | "delete" | "transaction"
>;

// Serialize configuration writes, including first connections where no row exists yet.
export function withIntegrationLock<T>(
  db: dbClient,
  environmentId: number,
  type: string,
  write: (tx: IntegrationDb) => Promise<T>,
) {
  return db.transaction(async (tx) => {
    if (type !== "stripe")
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${"provider:" + environmentId},0))`,
      );
    const key = `integration:${environmentId}:${type}`;
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`,
    );
    return write(tx);
  });
}

export const getByEnvironmentAndType = async (
  db: IntegrationDb,
  environmentId: number,
  type: string,
) => {
  return await db.query.environmentIntegrations.findFirst({
    where: and(
      eq(environmentIntegrations.environmentId, environmentId),
      eq(environmentIntegrations.type, type),
    ),
  });
};

export const getByWebhookToken = async (
  db: dbClient,
  type: string,
  token: string,
) => {
  return await db.query.environmentIntegrations.findFirst({
    where: and(
      eq(environmentIntegrations.type, type),
      sql`${environmentIntegrations.config}->>'webhookToken' = ${token}`,
    ),
  });
};

export const listByEnvironment = async (
  db: IntegrationDb,
  environmentId: number,
) => {
  return await db.query.environmentIntegrations.findMany({
    where: eq(environmentIntegrations.environmentId, environmentId),
    orderBy: [
      asc(environmentIntegrations.priority),
      asc(environmentIntegrations.id),
    ],
  });
};

export const listAll = async (db: dbClient) => {
  return await db.query.environmentIntegrations.findMany();
};

export const updateLastBounceCheckAt = async (
  db: dbClient,
  id: number,
  lastBounceCheckAt: Date,
) => {
  await db
    .update(environmentIntegrations)
    .set({ lastBounceCheckAt })
    .where(eq(environmentIntegrations.id, id));
};

export const upsertIntegration = async (
  db: IntegrationDb,
  environmentId: number,
  type: string,
  config: Record<string, unknown>,
  encryptedSecret: string | null,
  updatedBy: number | null,
  // Only applied on insert - reconfiguring an existing integration must
  // never change its place in the failover order.
  priorityIfNew: number,
) => {
  const [result] = await db
    .insert(environmentIntegrations)
    .values({
      environmentId,
      type,
      config,
      encryptedSecret,
      createdBy: updatedBy,
      updatedBy,
      priority: priorityIfNew,
    })
    .onConflictDoUpdate({
      target: [
        environmentIntegrations.environmentId,
        environmentIntegrations.type,
      ],
      set: {
        config,
        encryptedSecret,
        updatedBy,
        updatedAt: sql`greatest(clock_timestamp() at time zone 'UTC', ${environmentIntegrations.updatedAt} + interval '1 millisecond')`,
      },
    })
    .returning();

  if (!result) throw new Error("Failed to upsert integration");
  return result;
};

// Moves `type` to the front of the failover order, preserving the relative
// order of the rest. Returns undefined if the type isn't configured.
export const setPrimary = async (
  db: IntegrationDb,
  environmentId: number,
  type: string,
) => {
  const rows = await listByEnvironment(db, environmentId);
  const target = rows.find((row) => row.type === type);
  if (!target) return undefined;

  const reordered = [target, ...rows.filter((row) => row.type !== type)];

  await db.transaction(async (tx) => {
    for (const [i, row] of reordered.entries()) {
      await tx
        .update(environmentIntegrations)
        .set({ priority: i + 1 })
        .where(eq(environmentIntegrations.id, row.id));
    }
  });

  return { ...target, priority: 1 };
};

export const deleteIntegration = async (
  db: IntegrationDb,
  environmentId: number,
  type: string,
) => {
  const [result] = await db
    .delete(environmentIntegrations)
    .where(
      and(
        eq(environmentIntegrations.environmentId, environmentId),
        eq(environmentIntegrations.type, type),
      ),
    )
    .returning();

  return result;
};
