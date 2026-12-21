import {
  and,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
} from "drizzle-orm";

import type { dbClient } from "@subscriber.dev/db/client";
import {
  importObjectCleanup as cleanup,
  environments,
  subscriberImports as jobs,
  subscriberImportRows as rows,
} from "@subscriber.dev/db/schema";

import { importSubscribers } from "./subscriberImport.repo.js";

export type ImportJob = typeof jobs.$inferSelect;
type Status = ImportJob["status"];
export const reserve = (
  db: dbClient,
  input: Pick<
    ImportJob,
    "filename" | "size" | "fields" | "environmentId" | "createdBy"
  > & { listId?: string },
) =>
  db.transaction(async (tx) => {
    const created = await tx
      .insert(jobs)
      .values(input)
      .onConflictDoNothing()
      .returning();
    const job = created.at(0);
    if (job)
      await tx
        .insert(cleanup)
        .values({ publicId: job.publicId, retryAt: job.expiresAt });
    return created;
  });
export const history = (db: dbClient, environmentId: number) =>
  db
    .select()
    .from(jobs)
    .where(eq(jobs.environmentId, environmentId))
    .orderBy(desc(jobs.createdAt))
    .limit(50);
export async function find(
  db: dbClient,
  publicId: string,
  environmentId?: number,
) {
  const [job] = await db
    .select()
    .from(jobs)
    .where(
      and(
        eq(jobs.publicId, publicId),
        environmentId === undefined
          ? undefined
          : eq(jobs.environmentId, environmentId),
      ),
    );
  return job;
}
export async function transition(
  db: dbClient,
  job: ImportJob,
  status: Status,
  message: string | null = null,
  confirmOptIn = false,
) {
  const [next] = await db
    .update(jobs)
    .set({ status, message, updatedAt: new Date() })
    .where(
      and(
        eq(jobs.id, job.id),
        eq(jobs.status, job.status),
        eq(jobs.attempt, job.attempt),
        status === "importing" && !confirmOptIn
          ? and(eq(jobs.optedIn, 0), isNull(jobs.listId))
          : undefined,
        status === "checking" || status === "importing"
          ? gt(jobs.expiresAt, new Date())
          : undefined,
      ),
    )
    .returning();
  return next;
}

const current = (job: ImportJob) =>
  and(
    eq(jobs.id, job.id),
    eq(jobs.status, job.status),
    eq(jobs.attempt, job.attempt),
    gt(jobs.expiresAt, new Date()),
  );
export async function resetCheck(db: dbClient, job: ImportJob) {
  return db.transaction(async (tx) => {
    const [active] = await tx
      .update(jobs)
      .set({ attempt: sql`${jobs.attempt}+1`, total: 0, updatedAt: new Date() })
      .where(current(job))
      .returning();
    if (!active) return;
    await tx.delete(rows).where(eq(rows.importId, job.id));
    return active;
  });
}
type Candidate = Pick<typeof rows.$inferSelect, "data" | "line" | "error">;
export async function stage(db: dbClient, job: ImportJob, batch: Candidate[]) {
  return db.transaction(async (tx) => {
    const [active] = await tx
      .update(jobs)
      .set({
        total: sql`${jobs.total} + ${batch.length}`,
        updatedAt: new Date(),
      })
      .where(current(job))
      .returning();
    if (!active) return false;
    if (!active.createdBy) {
      await tx
        .update(jobs)
        .set({ status: "cancelled", updatedAt: new Date() })
        .where(eq(jobs.id, job.id));
      return false;
    }
    const { matches } = await importSubscribers(
      tx,
      job.environmentId,
      active.createdBy,
      batch.map((r) => r.data),
    );
    await tx.insert(rows).values(
      batch.map((r, i) => ({
        ...r,
        // A list-only opt-out supplies no global consent for a new subscriber.
        data:
          r.data.listOptOut &&
          !matches[i]?.publicId &&
          !job.fields.some(
            (field) => field === "subscribed" || field === "unsubscribed",
          )
            ? { ...r.data, optOut: true }
            : r.data,
        importId: job.id,
        expected: matches[i]?.publicId ?? null,
        revision: matches[i]?.revision ?? null,
        error: r.error ?? matches[i]?.error ?? null,
      })),
    );
    return true;
  });
}
export async function finishCheck(db: dbClient, job: ImportJob) {
  await db.transaction(async (tx) => {
    const [active] = await tx
      .select()
      .from(jobs)
      .where(current(job))
      .for("update");
    if (!active) return;
    // Before ANALYZE, PostgreSQL may estimate a single row for a fresh import
    // and rerun the entire window query per contact. Use a hash or merge join
    // for this short transaction so even duplicate-heavy files can spill to disk.
    await tx.execute(sql`SET LOCAL enable_nestloop = off`);
    await tx.execute(sql`
      WITH ranked AS MATERIALIZED (
        SELECT line, data, expected,
          count(*) OVER (PARTITION BY lower(data->>'email')) AS emails,
          count(*) OVER (PARTITION BY data->>'externalId') AS ids,
          count(*) OVER (PARTITION BY expected) AS people
        FROM subscriber_import_rows
        WHERE "importId" = ${job.id}
      )
      UPDATE subscriber_import_rows r SET error = 'Duplicate subscriber.'
      FROM ranked x
      WHERE r."importId" = ${job.id} AND r.line = x.line AND r.error IS NULL
        AND ((x.data ? 'email' AND x.emails > 1)
          OR (x.data ? 'externalId' AND x.ids > 1)
          OR (x.expected IS NOT NULL AND x.people > 1))
    `);
    const [counts] = await tx
      .select({
        invalid: sql<number>`count(*) filter(where error is not null)::int`,
        created: sql<number>`count(*) filter(where error is null and expected is null)::int`,
        optedIn: sql<number>`count(*) filter(where error is null and expected is null and not (data ? 'optOut'))::int`,
        optOuts: sql<number>`count(*) filter(where error is null and data ? 'optOut')::int`,
      })
      .from(rows)
      .where(eq(rows.importId, job.id));
    await tx
      .update(jobs)
      .set({ ...counts, status: "ready", updatedAt: new Date() })
      .where(eq(jobs.id, job.id));
  });
}

// Lock the job and advance the cursor in the same transaction as the writes.
// A retried delivery always reads the next uncommitted batch.
export async function applyNext(db: dbClient, job: ImportJob) {
  return db.transaction(async (tx) => {
    const [active] = await tx
      .select()
      .from(jobs)
      .where(current(job))
      .for("update");
    if (!active) return;
    const [env] = await tx
      .select({ id: environments.id })
      .from(environments)
      .where(
        and(
          eq(environments.id, job.environmentId),
          isNull(environments.deletedAt),
        ),
      );
    if (!active.createdBy || !env) {
      await tx
        .update(jobs)
        .set({ status: "cancelled", updatedAt: new Date() })
        .where(eq(jobs.id, job.id));
      return;
    }
    const batch = await tx
      .select()
      .from(rows)
      .where(
        and(
          eq(rows.importId, job.id),
          gt(rows.line, active.cursor),
          isNull(rows.error),
        ),
      )
      .orderBy(rows.line)
      .limit(500);
    if (!batch.length) throw new Error("Missing import rows");
    const result = await importSubscribers(
      tx,
      job.environmentId,
      active.createdBy,
      batch.map((r) => r.data),
      batch.map((r) => r.expected),
      batch.map((r) => r.revision),
      job.listId,
    );
    if (!result.applied) {
      await tx
        .update(jobs)
        .set({
          status: "failed",
          message:
            "Subscriber details changed after review. Check the file again. Completed batches were saved.",
          updatedAt: new Date(),
        })
        .where(eq(jobs.id, job.id));
      return;
    }
    const processed = active.processed + batch.length;
    const done = processed === active.total - active.invalid;
    await tx
      .update(jobs)
      .set({
        processed,
        cursor: batch.at(-1)?.line,
        status: done ? "completed" : "importing",
        updatedAt: new Date(),
      })
      .where(eq(jobs.id, job.id));
    return { done, jobIds: result.jobIds };
  });
}

export const errors = (db: dbClient, job: ImportJob, after: number) =>
  db
    .select({ line: rows.line, error: rows.error, data: rows.data })
    .from(rows)
    .where(
      and(
        eq(rows.importId, job.id),
        gt(rows.line, after),
        isNotNull(rows.error),
      ),
    )
    .orderBy(rows.line)
    .limit(500);
export async function maintenance(db: dbClient) {
  const now = new Date();
  await db
    .update(jobs)
    .set({ status: "expired", updatedAt: now })
    .where(
      and(
        inArray(jobs.status, ["checking", "uploading", "ready", "importing"]),
        or(
          lt(jobs.expiresAt, now),
          and(
            eq(jobs.status, "uploading"),
            lt(jobs.createdAt, new Date(Date.now() - 30 * 60000)),
          ),
        ),
      ),
    );
  return db
    .select()
    .from(jobs)
    .where(and(isNull(jobs.cleanedAt), lt(jobs.expiresAt, now)))
    .orderBy(jobs.expiresAt)
    .limit(100);
}

export function stalled(db: dbClient) {
  return db
    .select()
    .from(jobs)
    .where(
      and(
        inArray(jobs.status, ["checking", "importing"]),
        gt(jobs.expiresAt, new Date()),
        lt(jobs.updatedAt, new Date(Date.now() - 60000)),
      ),
    )
    .orderBy(jobs.updatedAt)
    .limit(100);
}

// Lease a bounded group before making any network requests. Failed deletes
// remain scheduled even after a workspace and its import history disappear.
export function claimObjects(db: dbClient) {
  return db.transaction(async (tx) => {
    const due = await tx
      .select()
      .from(cleanup)
      .where(lt(cleanup.retryAt, new Date()))
      .orderBy(cleanup.retryAt)
      .limit(10)
      .for("update", { skipLocked: true });
    if (due.length)
      await tx
        .update(cleanup)
        .set({ retryAt: new Date(Date.now() + 15 * 60000) })
        .where(
          inArray(
            cleanup.publicId,
            due.map((r) => r.publicId),
          ),
        );
    return due;
  });
}
export const removed = (db: dbClient, publicId: string) =>
  db.delete(cleanup).where(eq(cleanup.publicId, publicId));
export async function clean(db: dbClient, job: ImportJob) {
  await db.transaction(async (tx) => {
    await tx.delete(rows).where(eq(rows.importId, job.id));
    await tx
      .update(jobs)
      .set({ cleanedAt: new Date() })
      .where(eq(jobs.id, job.id));
  });
}
