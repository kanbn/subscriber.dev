import { and, eq, inArray } from "drizzle-orm";

import type { dbClient } from "@subscriber.dev/db/client";
import {
  removedSubscriberTags,
  subscriberTags,
} from "@subscriber.dev/db/schema";

export const addTag = async (
  db: dbClient,
  data: {
    subscriberId: number;
    environmentId: number;
    tag: string;
    createdBy: number | null;
  },
) => {
  const [result] = await db
    .insert(subscriberTags)
    .values({
      subscriberId: data.subscriberId,
      environmentId: data.environmentId,
      tag: data.tag,
      createdBy: data.createdBy,
    })
    .onConflictDoNothing({
      target: [subscriberTags.subscriberId, subscriberTags.tag],
    })
    .returning();

  return result;
};

export const removeTag = async (
  db: dbClient,
  subscriberId: number,
  tag: string,
) => {
  return db.transaction(async (tx) => {
    const [result] = await tx
      .delete(subscriberTags)
      .where(
        and(
          eq(subscriberTags.subscriberId, subscriberId),
          eq(subscriberTags.tag, tag),
        ),
      )
      .returning();

    if (result)
      await tx.insert(removedSubscriberTags).values({
        subscriberId: result.subscriberId,
        tag: result.tag,
        addedAt: result.createdAt,
      });
    return result;
  });
};

export const listTagsForSubscriber = async (
  db: dbClient,
  subscriberId: number,
) => {
  return await db.query.subscriberTags.findMany({
    where: eq(subscriberTags.subscriberId, subscriberId),
  });
};

export const listDistinctTagsForEnvironment = async (
  db: dbClient,
  environmentId: number,
) => {
  const rows = await db
    .selectDistinct({ tag: subscriberTags.tag })
    .from(subscriberTags)
    .where(eq(subscriberTags.environmentId, environmentId))
    .orderBy(subscriberTags.tag);

  return rows.map((row) => row.tag);
};

// Apply just the requested changes so concurrent edits to other tags survive.
export async function changeTags(
  db: dbClient,
  subscriberId: number,
  environmentId: number,
  createdBy: number | null,
  changes: { add: string[]; remove: string[] },
) {
  await db.transaction(async (tx) => {
    if (changes.remove.length) {
      const removed = await tx
        .delete(subscriberTags)
        .where(
          and(
            eq(subscriberTags.subscriberId, subscriberId),
            eq(subscriberTags.environmentId, environmentId),
            inArray(subscriberTags.tag, changes.remove),
          ),
        )
        .returning({
          tag: subscriberTags.tag,
          addedAt: subscriberTags.createdAt,
        });
      if (removed.length)
        await tx
          .insert(removedSubscriberTags)
          .values(removed.map((row) => ({ ...row, subscriberId })));
    }
    if (changes.add.length)
      await tx
        .insert(subscriberTags)
        .values(
          changes.add.map((tag) => ({
            subscriberId,
            environmentId,
            tag,
            createdBy,
          })),
        )
        .onConflictDoNothing({
          target: [subscriberTags.subscriberId, subscriberTags.tag],
        });
  });
}
