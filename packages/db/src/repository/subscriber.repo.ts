import type { SQL } from "drizzle-orm";
import {
  and,
  count,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNull,
  max,
  or,
  sql,
} from "drizzle-orm";

import type { dbClient } from "@subscriber.dev/db/client";
import {
  environments,
  subscriberPreferences,
  subscribers,
  workspaceMembers,
} from "@subscriber.dev/db/schema";
import { generateUID } from "@subscriber.dev/shared/utils";

import { memberIds } from "./list.repo.js";
import { literalSubstring } from "./search.js";

export const getEnvironmentById = async (
  db: dbClient,
  environmentId: number,
) => {
  return await db.query.environments.findFirst({
    where: and(
      eq(environments.id, environmentId),
      isNull(environments.deletedAt),
    ),
  });
};

export const getEnvironmentByPublicId = async (
  db: dbClient,
  publicId: string,
) => {
  return await db.query.environments.findFirst({
    where: and(
      eq(environments.publicId, publicId),
      isNull(environments.deletedAt),
    ),
  });
};

export type EnvironmentForUser = NonNullable<
  Awaited<ReturnType<typeof getEnvironmentForUser>>
>;

export const getEnvironmentForUser = async (
  db: dbClient,
  userId: number,
  publicId: string,
) => {
  const [result] = await db
    .select({
      id: environments.id,
      publicId: environments.publicId,
      workspaceId: environments.workspaceId,
      name: environments.name,
      slug: environments.slug,
    })
    .from(environments)
    .innerJoin(
      workspaceMembers,
      eq(environments.workspaceId, workspaceMembers.workspaceId),
    )
    .where(
      and(
        eq(environments.publicId, publicId),
        eq(workspaceMembers.userId, userId),
        isNull(environments.deletedAt),
        isNull(workspaceMembers.deletedAt),
      ),
    );

  return result;
};

export const getSubscriberByEmail = async (
  db: dbClient,
  environmentId: number,
  email: string,
) => {
  return await db.query.subscribers.findFirst({
    where: and(
      eq(subscribers.environmentId, environmentId),
      sql`lower(${subscribers.email}) = lower(${email})`,
      isNull(subscribers.deletedAt),
    ),
  });
};

export const getSubscriberByExternalId = async (
  db: dbClient,
  environmentId: number,
  externalId: string,
) => {
  return await db.query.subscribers.findFirst({
    where: and(
      eq(subscribers.environmentId, environmentId),
      eq(subscribers.externalId, externalId),
      isNull(subscribers.deletedAt),
    ),
  });
};

export const createSubscriber = async (
  db: dbClient,
  data: {
    environmentId: number;
    publicId?: string | null;
    email?: string | null;
    phone?: string | null;
    externalId?: string | null;
    firstName?: string | null;
    lastName?: string | null;
    name?: string | null;
    attributes?: Record<string, unknown> | null;
    createdBy: number | null;
    createdVia: string;
  },
) => {
  const [result] = await db
    .insert(subscribers)
    .values({
      publicId: data.publicId ?? generateUID(),
      environmentId: data.environmentId,
      email: data.email ?? null,
      phone: data.phone ?? null,
      externalId: data.externalId ?? null,
      firstName: data.firstName ?? null,
      lastName: data.lastName ?? null,
      name: data.name ?? null,
      attributes: data.attributes ?? null,
      createdBy: data.createdBy,
      createdVia: data.createdVia,
      updatedBy: data.createdBy,
    })
    .returning();

  return result;
};

export const getLatestPreferenceVersion = async (
  db: dbClient,
  subscriberId: number,
): Promise<number> => {
  const result = await db
    .select({ maxVersion: max(subscriberPreferences.version) })
    .from(subscriberPreferences)
    .where(eq(subscriberPreferences.subscriberId, subscriberId));

  return result[0]?.maxVersion ?? 0;
};

export const createSubscriberPreferences = async (
  db: dbClient,
  data: {
    subscriberId: number;
    email: boolean;
    fromUnsubscribeLink?: boolean;
  },
) => {
  // Get the latest version for this subscriber
  const latestVersion = await getLatestPreferenceVersion(db, data.subscriberId);
  const nextVersion = latestVersion + 1;

  const [result] = await db
    .insert(subscriberPreferences)
    .values({
      publicId: generateUID(),
      subscriberId: data.subscriberId,
      email: data.email,
      version: nextVersion,
      fromUnsubscribeLink: data.fromUnsubscribeLink ?? false,
    })
    .returning();

  return result;
};

export const getSubscriberById = async (db: dbClient, id: number) => {
  return await db.query.subscribers.findFirst({
    where: eq(subscribers.id, id),
  });
};

export const getSubscriberByPublicId = async (
  db: dbClient,
  environmentId: number,
  publicId: string,
) => {
  return await db.query.subscribers.findFirst({
    where: and(
      eq(subscribers.environmentId, environmentId),
      eq(subscribers.publicId, publicId),
      isNull(subscribers.deletedAt),
    ),
  });
};

export const findSubscriberForUpsert = async (
  db: dbClient,
  environmentId: number,
  identifiers: {
    publicId?: string | null;
    externalId?: string | null;
    email?: string | null;
  },
) => {
  if (identifiers.publicId) {
    const match = await getSubscriberByPublicId(
      db,
      environmentId,
      identifiers.publicId,
    );
    if (match) return match;
  }

  if (identifiers.externalId) {
    const match = await getSubscriberByExternalId(
      db,
      environmentId,
      identifiers.externalId,
    );
    if (match) return match;
  }

  if (identifiers.email) {
    const match = await getSubscriberByEmail(
      db,
      environmentId,
      identifiers.email,
    );
    if (match) return match;
  }

  return undefined;
};

export const latestPreferencePerSubscriber = (
  db: dbClient,
  environmentId: number,
) => {
  return db
    .selectDistinctOn([subscriberPreferences.subscriberId], {
      subscriberId: subscriberPreferences.subscriberId,
      email: subscriberPreferences.email,
      createdAt: subscriberPreferences.createdAt,
    })
    .from(subscriberPreferences)
    .innerJoin(
      subscribers,
      eq(subscribers.id, subscriberPreferences.subscriberId),
    )
    .where(eq(subscribers.environmentId, environmentId))
    .orderBy(
      subscriberPreferences.subscriberId,
      desc(subscriberPreferences.version),
    )
    .as("latest_preference_per_subscriber");
};

export const latestOptedInOrOutSubscriberIds = (
  db: dbClient,
  environmentId: number,
  emailOptedIn: boolean,
) => {
  const latest = latestPreferencePerSubscriber(db, environmentId);

  return db
    .select({ subscriberId: latest.subscriberId })
    .from(latest)
    .where(eq(latest.email, emailOptedIn));
};

export const getSubscriberCounts = async (
  db: dbClient,
  environmentId: number,
  sinceDate: Date,
): Promise<{ total: number; newInPeriod: number }> => {
  const [totalRow] = await db
    .select({ count: count() })
    .from(subscribers)
    .where(
      and(
        eq(subscribers.environmentId, environmentId),
        isNull(subscribers.deletedAt),
      ),
    );

  const [recentRow] = await db
    .select({ count: count() })
    .from(subscribers)
    .where(
      and(
        eq(subscribers.environmentId, environmentId),
        isNull(subscribers.deletedAt),
        gte(subscribers.createdAt, sinceDate),
      ),
    );

  return { total: totalRow?.count ?? 0, newInPeriod: recentRow?.count ?? 0 };
};

export const getOptedOutCounts = async (
  db: dbClient,
  environmentId: number,
  sinceDate: Date,
): Promise<{ total: number; recent: number }> => {
  const latest = latestPreferencePerSubscriber(db, environmentId);

  const [totalRow] = await db
    .select({ count: count() })
    .from(latest)
    .where(eq(latest.email, false));

  const [recentRow] = await db
    .select({ count: count() })
    .from(latest)
    .where(and(eq(latest.email, false), gte(latest.createdAt, sinceDate)));

  return { total: totalRow?.count ?? 0, recent: recentRow?.count ?? 0 };
};

export const listSubscribers = async (
  db: dbClient,
  environmentId: number,
  opts: {
    limit: number;
    offset: number;
    publicId?: string;
    email?: string;
    externalId?: string;
    listId?: string;
    listStatus?: "subscribed" | "unsubscribed";
    emailOptedIn?: boolean;
    q?: string;
  },
) => {
  return await db.query.subscribers.findMany({
    where: and(
      eq(subscribers.environmentId, environmentId),
      isNull(subscribers.deletedAt),
      opts.listId
        ? inArray(
            subscribers.id,
            memberIds(
              db,
              environmentId,
              opts.listId,
              opts.listStatus !== "unsubscribed",
            ),
          )
        : undefined,
      opts.publicId ? eq(subscribers.publicId, opts.publicId) : undefined,
      opts.email
        ? sql`lower(${subscribers.email}) = lower(${opts.email})`
        : undefined,
      opts.externalId ? eq(subscribers.externalId, opts.externalId) : undefined,
      opts.emailOptedIn !== undefined
        ? inArray(
            subscribers.id,
            latestOptedInOrOutSubscriberIds(
              db,
              environmentId,
              opts.emailOptedIn,
            ),
          )
        : undefined,
      opts.q
        ? or(
            ilike(subscribers.email, `%${opts.q}%`),
            ilike(subscribers.phone, `%${opts.q}%`),
            ilike(subscribers.externalId, `%${opts.q}%`),
            ilike(subscribers.firstName, `%${opts.q}%`),
            ilike(subscribers.lastName, `%${opts.q}%`),
            ilike(subscribers.name, `%${opts.q}%`),
          )
        : undefined,
    ),
    orderBy: [desc(subscribers.createdAt), desc(subscribers.id)],
    limit: opts.limit,
    offset: opts.offset,
  });
};

export const updateSubscriber = async (
  db: dbClient,
  id: number,
  data: {
    email?: string | null;
    phone?: string | null;
    externalId?: string | null;
    firstName?: string | null;
    lastName?: string | null;
    name?: string | null;
    attributes?: Record<string, unknown> | null;
    updatedBy: number | null;
  },
) => {
  const [result] = await db
    .update(subscribers)
    .set({ ...data, updatedAt: new Date() })
    .where(and(eq(subscribers.id, id), isNull(subscribers.deletedAt)))
    .returning();

  return result;
};

export const softDeleteSubscriber = async (
  db: dbClient,
  id: number,
  deletedBy: number | null,
) => {
  const [result] = await db
    .update(subscribers)
    .set({ deletedAt: new Date(), deletedBy, updatedAt: new Date() })
    .where(and(eq(subscribers.id, id), isNull(subscribers.deletedAt)))
    .returning();

  return result;
};

export const getLatestPreferences = async (
  db: dbClient,
  subscriberId: number,
) => {
  return await db.query.subscriberPreferences.findFirst({
    where: eq(subscriberPreferences.subscriberId, subscriberId),
    orderBy: desc(subscriberPreferences.version),
  });
};

function audienceFilter(environmentId: number, condition: SQL) {
  return and(
    eq(subscribers.environmentId, environmentId),
    isNull(subscribers.deletedAt),
    condition,
  );
}

export async function listAudienceIds(
  db: dbClient,
  environmentId: number,
  condition: SQL,
) {
  const rows = await db
    .select({ id: subscribers.id })
    .from(subscribers)
    .where(audienceFilter(environmentId, condition));
  return rows.map((row) => row.id);
}

export async function countAudience(
  db: dbClient,
  environmentId: number,
  condition: SQL,
) {
  const [row] = await db
    .select({ matchedCount: count() })
    .from(subscribers)
    .where(audienceFilter(environmentId, condition));
  return row?.matchedCount ?? 0;
}

export function listAudienceRecipients(
  db: dbClient,
  environmentId: number,
  condition: SQL,
  limit: number,
  offset: number,
  q?: string,
) {
  return db
    .select({
      publicId: subscribers.publicId,
      name: subscribers.name,
      firstName: subscribers.firstName,
      lastName: subscribers.lastName,
      email: subscribers.email,
    })
    .from(subscribers)
    .where(
      and(
        audienceFilter(environmentId, condition),
        q
          ? or(
              ilike(subscribers.email, literalSubstring(q)),
              ilike(subscribers.name, literalSubstring(q)),
              ilike(
                sql`concat_ws(' ', ${subscribers.firstName}, ${subscribers.lastName})`,
                literalSubstring(q),
              ),
            )
          : undefined,
      ),
    )
    .orderBy(desc(subscribers.createdAt), desc(subscribers.id))
    .limit(limit)
    .offset(offset);
}
