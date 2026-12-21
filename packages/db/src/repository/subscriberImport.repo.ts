import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";

import type { dbClient } from "@subscriber.dev/db/client";
import type { Row as ImportRow } from "@subscriber.dev/shared/subscriberCsv";
import {
  environments,
  subscriberPreferences,
  subscribers,
} from "@subscriber.dev/db/schema";
import { generateUID } from "@subscriber.dev/shared/utils";

import { enrollImported } from "./list.repo.js";
import { cancelPendingInTransaction } from "./workflowRun.repo.js";

interface Match {
  revision?: string;
  publicId: string | null;
  error?: string;
}

// Preview and write use the same matching rules. A write must agree with the
// preview, including which rows were new, before any part of the batch commits.
export function importSubscribers(
  db: Pick<dbClient, "transaction">,
  environmentId: number,
  userId: number,
  rows: ImportRow[],
  expected?: (string | null)[],
  revisions?: (string | null)[],
  listId?: string | null,
) {
  return db.transaction(async (tx) => {
    if (expected)
      await tx
        .select({ id: environments.id })
        .from(environments)
        .where(eq(environments.id, environmentId))
        .for("no key update");
    const emails = rows.flatMap((r) =>
      r.email ? [r.email.toLowerCase()] : [],
    );
    const externalIds = rows.flatMap((r) =>
      r.externalId ? [r.externalId] : [],
    );
    const lookup = tx
      .select({
        id: subscribers.id,
        revision: sql<string>`xmin::text`,
        publicId: subscribers.publicId,
        email: subscribers.email,
        externalId: subscribers.externalId,
      })
      .from(subscribers)
      .where(
        and(
          eq(subscribers.environmentId, environmentId),
          isNull(subscribers.deletedAt),
          or(
            inArray(sql<string>`lower(${subscribers.email})`, emails),
            inArray(subscribers.externalId, externalIds),
          ),
        ),
      )
      .orderBy(subscribers.id);
    const people = await (expected ? lookup.for("update") : lookup);
    const byEmail = new Map<string, (typeof people)[number] | null>();
    const byExternal = new Map<string, (typeof people)[number]>();
    for (const person of people) {
      if (person.email) {
        const key = person.email.toLowerCase();
        byEmail.set(key, byEmail.has(key) ? null : person);
      }
      if (person.externalId) byExternal.set(person.externalId, person);
    }
    const seen = new Set<string>();
    const matches = rows.map((row, i): Match => {
      const email = row.email?.toLowerCase();
      const address = email ? byEmail.get(email) : undefined;
      const external = row.externalId
        ? byExternal.get(row.externalId)
        : undefined;
      const person = external ?? address;
      const publicId = person?.publicId ?? null;
      if (
        address === null ||
        (address && external && address.id !== external.id) ||
        (person?.email && email && person.email.toLowerCase() !== email) ||
        (person?.externalId &&
          row.externalId &&
          person.externalId !== row.externalId)
      )
        return { publicId, error: "Conflicting email or external ID." };
      if (
        (expected && expected[i] !== publicId) ||
        (revisions && revisions[i] !== (person?.revision ?? null))
      )
        return {
          publicId,
          error: "Subscriber changed since review. Check the file again.",
        };
      const keys = [
        ...(email ? ["email:" + email] : []),
        ...(row.externalId ? ["external:" + row.externalId] : []),
        ...(publicId ? ["person:" + publicId] : []),
      ];
      if (keys.some((k) => seen.has(k)))
        return { publicId, error: "Duplicate subscriber." };
      keys.forEach((k) => seen.add(k));
      return { publicId, revision: person?.revision };
    });
    if (!expected || matches.some((m) => m.error))
      return { matches, applied: false, jobIds: [] };

    const changes = rows.map(({ optOut, ...fields }, i) => ({
      ...fields,
      publicId: matches[i]?.publicId ?? generateUID(),
      optOut: !!optOut,
    }));
    const optOuts = new Set(
      changes.filter((r) => r.optOut).map((r) => r.publicId),
    );
    const fresh = changes.filter((_, i) => !matches[i]?.publicId);
    const edits = changes.filter((_, i) => matches[i]?.publicId);
    if (edits.length) {
      // Preserve omitted fields and the spelling of existing identifiers.
      await tx.execute(sql`
      UPDATE "subscribers" s SET
        "email" = coalesce(nullif(s.email,''), r.email),
        "externalId" = coalesce(nullif(s."externalId",''), r."externalId"),
        "firstName" = coalesce(r."firstName", s."firstName"),
        "lastName" = coalesce(r."lastName", s."lastName"),
        "name" = coalesce(r.name, s.name),
        "phone" = coalesce(r.phone, s.phone),
        "updatedAt" = now(), "updatedBy" = ${userId}
      FROM jsonb_to_recordset(${JSON.stringify(edits)}::jsonb) AS r(
        "publicId" text, email text, "externalId" text, "firstName" text, "lastName" text, name text, phone text)
      WHERE s."environmentId" = ${environmentId} AND s."publicId" = r."publicId" AND s."deletedAt" IS NULL
    `);
    }
    const created = fresh.length
      ? await tx
          .insert(subscribers)
          .values(
            fresh.map((r) => ({
              publicId: r.publicId,
              environmentId,
              email: r.email,
              externalId: r.externalId,
              name: r.name,
              phone: r.phone,
              firstName: r.firstName,
              lastName: r.lastName,
              createdVia: "csv",
              createdBy: userId,
              updatedBy: userId,
            })),
          )
          .returning({ id: subscribers.id, publicId: subscribers.publicId })
      : [];
    const preferences = created.map((p) => ({
      subscriberId: p.id,
      email: !optOuts.has(p.publicId),
      version: 1,
    }));
    const ids = people.filter((p) => optOuts.has(p.publicId)).map((p) => p.id);
    let jobIds: string[] = [];
    if (ids.length) {
      const latest = await tx
        .selectDistinctOn([subscriberPreferences.subscriberId], {
          id: subscriberPreferences.subscriberId,
          email: subscriberPreferences.email,
          version: subscriberPreferences.version,
        })
        .from(subscriberPreferences)
        .where(inArray(subscriberPreferences.subscriberId, ids))
        .orderBy(
          subscriberPreferences.subscriberId,
          desc(subscriberPreferences.version),
        );
      const current = new Map(latest.map((p) => [p.id, p]));
      const changed = ids.filter((id) => current.get(id)?.email !== false);
      for (const id of changed)
        preferences.push({
          subscriberId: id,
          email: false,
          version: (current.get(id)?.version ?? 0) + 1,
        });
      if (changed.length)
        jobIds = (
          await cancelPendingInTransaction(
            tx,
            changed,
            "Subscriber opted out of email",
          )
        ).jobIds;
    }
    if (preferences.length)
      await tx.insert(subscriberPreferences).values(preferences);
    if (listId) {
      const accepted = new Set(
        changes
          .filter((r) => !r.optOut && !r.listOptOut)
          .map((r) => r.publicId),
      );
      const eligible = [...people, ...created]
        .filter((p) => accepted.has(p.publicId))
        .map((p) => p.id);
      const declined = new Set(
        changes.filter((r) => r.listOptOut).map((r) => r.publicId),
      );
      const removed = [...people, ...created]
        .filter((p) => declined.has(p.publicId))
        .map((p) => p.id);
      if (!(await enrollImported(tx, environmentId, listId, eligible, removed)))
        throw new Error("The selected list is unavailable.");
    }
    return { matches, applied: true, jobIds };
  });
}
