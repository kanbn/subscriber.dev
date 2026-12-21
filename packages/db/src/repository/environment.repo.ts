import { and, asc, eq, isNull, sql } from "drizzle-orm";

import type { dbClient } from "@subscriber.dev/db/client";
import { environments } from "@subscriber.dev/db/schema";
import { generateSlug, generateUID } from "@subscriber.dev/shared/utils";

const fields = {
  publicId: environments.publicId,
  name: environments.name,
  slug: environments.slug,
};

export const listForWorkspace = (db: dbClient, workspaceId: number) =>
  db
    .select(fields)
    .from(environments)
    .where(
      and(
        eq(environments.workspaceId, workspaceId),
        isNull(environments.deletedAt),
      ),
    )
    .orderBy(asc(environments.createdAt), asc(environments.id));

export function saveEnvironment(
  db: dbClient,
  workspaceId: number,
  userId: number,
  name: string,
  publicId?: string,
) {
  return db.transaction(async (tx) => {
    // Names can change independently of slugs. Serialize name checks with writes.
    const key = `environment-names:${workspaceId}`;
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`,
    );
    const rows = await tx
      .select({ ...fields, deletedAt: environments.deletedAt })
      .from(environments)
      .where(eq(environments.workspaceId, workspaceId));
    const active = rows.filter((row) => !row.deletedAt);
    if (
      publicId !== undefined &&
      !active.some((row) => row.publicId === publicId)
    )
      return "missing" as const;
    if (
      active.some(
        (row) =>
          row.publicId !== publicId &&
          row.name.trim().toLowerCase() === name.toLowerCase(),
      )
    )
      return "duplicate" as const;

    if (publicId !== undefined) {
      const [updated] = await tx
        .update(environments)
        .set({ name, updatedAt: new Date(), updatedBy: userId })
        .where(
          and(
            eq(environments.workspaceId, workspaceId),
            eq(environments.publicId, publicId),
            isNull(environments.deletedAt),
          ),
        )
        .returning(fields);
      return updated ?? ("missing" as const);
    }

    const id = generateUID();
    const slug = generateSlug(name);
    const [created] = await tx
      .insert(environments)
      .values({
        publicId: id,
        workspaceId,
        name,
        slug: !slug || rows.some((row) => row.slug === slug) ? id : slug,
        createdBy: userId,
        updatedBy: userId,
      })
      .returning(fields);
    return created;
  });
}
