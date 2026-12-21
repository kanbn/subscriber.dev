import { sql } from "drizzle-orm";
import {
  bigint,
  bigserial,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

import type { Field, Row } from "@subscriber.dev/shared/subscriberCsv";
import { generateUID } from "@subscriber.dev/shared/utils";

import { environments } from "./environments.js";
import { users } from "./users.js";

export const importStates = [
  "uploading",
  "checking",
  "ready",
  "importing",
  "completed",
  "cancelled",
  "failed",
  "expired",
] as const;
export const subscriberImports = pgTable(
  "subscriber_imports",
  {
    id: bigserial({ mode: "number" }).primaryKey(),
    publicId: text()
      .unique()
      .notNull()
      .$defaultFn(() => generateUID()),
    environmentId: bigint({ mode: "number" })
      .notNull()
      .references(() => environments.id, { onDelete: "cascade" }),
    createdBy: bigint({ mode: "number" }).references(() => users.id, {
      onDelete: "set null",
    }),
    filename: text().notNull(),
    size: integer().notNull(),
    listId: text(),
    fields: jsonb().$type<Field[]>().notNull(),
    status: text({ enum: importStates }).notNull().default("uploading"),
    total: integer().notNull().default(0),
    invalid: integer().notNull().default(0),
    created: integer().notNull().default(0),
    optedIn: integer().notNull().default(0),
    optOuts: integer().notNull().default(0),
    attempt: integer().notNull().default(0),
    processed: integer().notNull().default(0),
    cursor: integer().notNull().default(0),
    message: text(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp({ withTimezone: true })
      .notNull()
      .default(sql`now() + interval '24 hours'`),
    cleanedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    uniqueIndex("subscriber_imports_active")
      .on(t.environmentId)
      .where(sql`status in ('uploading','checking','ready','importing')`),
    index("subscriber_imports_history").on(t.environmentId, t.createdAt),
    index("subscriber_imports_cleanup")
      .on(t.expiresAt)
      .where(sql`"cleanedAt" is null`),
  ],
);

export const subscriberImportRows = pgTable(
  "subscriber_import_rows",
  {
    importId: bigint({ mode: "number" })
      .notNull()
      .references(() => subscriberImports.id, { onDelete: "cascade" }),
    line: integer().notNull(),
    data: jsonb().$type<Row>().notNull(),
    expected: text(),
    revision: text(),
    error: text(),
  },
  (t) => [primaryKey({ columns: [t.importId, t.line] })],
);

// This schedule survives a workspace cascade. It contains no contact data.
export const importObjectCleanup = pgTable(
  "import_object_cleanup",
  {
    publicId: text().primaryKey(),
    retryAt: timestamp({ withTimezone: true }).notNull(),
  },
  (t) => [index("import_object_cleanup_due").on(t.retryAt)],
);
