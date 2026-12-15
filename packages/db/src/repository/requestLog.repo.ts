import { desc, eq } from "drizzle-orm";

import type { dbClient } from "../client.js";
import { requestLogs } from "../schema/index.js";

export const record = (db: dbClient, entry: typeof requestLogs.$inferInsert) =>
  db.insert(requestLogs).values(entry);

export const list = (
  db: dbClient,
  environmentId: number,
  limit: number,
  offset: number,
) =>
  db
    .select({
      publicId: requestLogs.publicId,
      method: requestLogs.method,
      endpoint: requestLogs.endpoint,
      status: requestLogs.status,
      createdAt: requestLogs.createdAt,
    })
    .from(requestLogs)
    .where(eq(requestLogs.environmentId, environmentId))
    .orderBy(desc(requestLogs.createdAt), desc(requestLogs.id))
    .limit(limit)
    .offset(offset);
