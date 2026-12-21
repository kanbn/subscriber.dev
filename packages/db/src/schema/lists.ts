import { sql } from "drizzle-orm";
import {
  bigint,
  bigserial,
  boolean,
  index,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  varchar,
} from "drizzle-orm/pg-core";

import { generateUID } from "@subscriber.dev/shared/utils";

import { environments } from "./environments.js";
import { subscribers } from "./subscribers.js";
import { workflowTriggers } from "./workflows.js";

const identity = () => ({
  id: bigserial("id", { mode: "number" }).primaryKey(),
  publicId: text("publicId")
    .unique()
    .notNull()
    .$defaultFn(() => generateUID()),
  createdAt: timestamp("createdAt", { withTimezone: true })
    .defaultNow()
    .notNull(),
});
export const lists = pgTable(
  "lists",
  {
    ...identity(),
    environmentId: bigint("environmentId", { mode: "number" })
      .references(() => environments.id, { onDelete: "cascade" })
      .notNull(),
    name: varchar("name", { length: 100 }).notNull(),
    description: varchar("description", { length: 500 }).notNull().default(""),
    visible: boolean("visible").notNull().default(true),
    archivedAt: timestamp("archivedAt", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("list_name")
      .on(t.environmentId, sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} is null`),
  ],
);
const subscription = () => ({
  ...identity(),
  listId: bigint("listId", { mode: "number" })
    .references(() => lists.id, { onDelete: "cascade" })
    .notNull(),
  subscriberId: bigint("subscriberId", { mode: "number" })
    .references(() => subscribers.id, { onDelete: "cascade" })
    .notNull(),
  channel: text("channel").notNull(),
  subscribed: boolean("subscribed").notNull(),
});
export const listSubscriptions = pgTable(
  "list_subscriptions",
  {
    ...subscription(),
    revision: text("revision").notNull(),
  },
  (t) => [
    unique("subscription_identity").on(t.listId, t.subscriberId, t.channel),
    index("subscriber_lists").on(t.subscriberId),
  ],
);
export const listSubscriptionEvents = pgTable(
  "list_subscription_events",
  {
    ...subscription(),
    source: text("source").notNull(),
  },
  (t) => [index("subscription_history").on(t.subscriberId, t.createdAt)],
);

// Capture the workflows active at the time of the consent change. A retry
// must not trigger a new automation created after the event.
export const listDispatches = pgTable(
  "list_dispatches",
  {
    ...identity(),
    eventId: bigint("eventId", { mode: "number" })
      .notNull()
      .references(() => listSubscriptionEvents.id, { onDelete: "cascade" }),
    triggerId: bigint("triggerId", { mode: "number" })
      .notNull()
      .references(() => workflowTriggers.id, { onDelete: "cascade" }),
    retryAt: timestamp("retryAt", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    unique("list_dispatch_event_trigger").on(t.eventId, t.triggerId),
    index("list_dispatch_retry").on(t.retryAt),
  ],
);
