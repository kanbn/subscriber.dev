import { and, desc, eq, ilike, or, sql } from "drizzle-orm";

import type { dbClient } from "../client.js";
import { requestLogs } from "../schema/index.js";
import { literalSubstring } from "./search.js";

export const record = (db: dbClient, entry: typeof requestLogs.$inferInsert) =>
  db.insert(requestLogs).values(entry);

export const list = (
  db: dbClient,
  environmentId: number,
  limit: number,
  offset: number,
  filters: { q?: string; includeDashboard?: boolean } = {},
) =>
  db
    .select({
      publicId: requestLogs.publicId,
      dashboard: requestLogs.dashboard,
      method: requestLogs.method,
      endpoint: requestLogs.endpoint,
      status: requestLogs.status,
      createdAt: requestLogs.createdAt,
    })
    .from(requestLogs)
    .where(
      and(
        eq(requestLogs.environmentId, environmentId),
        filters.includeDashboard === false
          ? sql`${requestLogs.dashboard} is not true`
          : undefined,
        filters.q
          ? or(
              ilike(requestLogs.method, literalSubstring(filters.q)),
              ilike(requestLogs.endpoint, literalSubstring(filters.q)),
              ilike(
                sql`${requestLogs.status}::text`,
                literalSubstring(filters.q),
              ),
            )
          : undefined,
      ),
    )
    .orderBy(desc(requestLogs.createdAt), desc(requestLogs.id))
    .limit(limit)
    .offset(offset);
