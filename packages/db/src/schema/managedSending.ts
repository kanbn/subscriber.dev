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
} from "drizzle-orm/pg-core";

import { generateUID } from "@subscriber.dev/shared/utils";

import { environments } from "./environments.js";
import { workflowBroadcasts, workflowRunSteps } from "./workflows.js";
import { workspaces } from "./workspaces.js";

function identity() {
  return {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    publicId: text("publicId")
      .notNull()
      .unique()
      .$defaultFn(() => generateUID()),
    createdAt: timestamp("createdAt", { withTimezone: true })
      .notNull()
      .defaultNow(),
  };
}
const workspace = () =>
  bigint("workspaceId", { mode: "number" })
    .notNull()
    .references(() => workspaces.id, { onDelete: "cascade" });
const time = (name: string) => timestamp(name, { withTimezone: true });
export const managedPlans = pgTable("managed_plans", {
  ...identity(),
  workspaceId: workspace().unique(),
  monthlyLimit: integer("monthlyLimit").notNull(),
  paused: text("paused"),
  updatedAt: time("updatedAt").notNull().defaultNow(),
});
export interface SendingRecord {
  type: "TXT" | "MX" | "CNAME";
  name: string;
  value: string;
  verified: boolean;
}
export const managedDomains = pgTable("managed_domains", {
  ...identity(),
  workspaceId: workspace(),
  environmentId: bigint("environmentId", { mode: "number" })
    .notNull()
    .references(() => environments.id, { onDelete: "cascade" })
    .unique(),
  domain: text("domain").unique().notNull(),
  fromEmail: text("fromEmail"),
  fromName: text("fromName"),
  replyTo: text("replyTo"),
  records: jsonb("records").$type<SendingRecord[]>(),
  dmarc: text("dmarc"),
  verifiedAt: time("verifiedAt"),
  checkedAt: time("checkedAt"),
  checkErrorAt: time("checkErrorAt"),
  updatedAt: time("updatedAt").notNull().defaultNow(),
});
export const managedDeliveries = pgTable(
  "managed_deliveries",
  {
    ...identity(),
    workspaceId: workspace(),
    environmentId: bigint("environmentId", { mode: "number" })
      .notNull()
      .references(() => environments.id, { onDelete: "cascade" }),
    runStepId: bigint("runStepId", { mode: "number" })
      .references(() => workflowRunSteps.id, { onDelete: "set null" })
      .unique(),
    recipient: text("recipient").notNull(),
    messageId: text("messageId").unique(),
    feedback: text("feedback"),
    rejectedAt: time("rejectedAt"),
  },
  (t) => [
    index("managed_usage").on(t.workspaceId, t.createdAt),
    index("managed_recipient").on(t.workspaceId, t.recipient),
  ],
);
export const managedAudit = pgTable(
  "managed_audit",
  {
    ...identity(),
    workspaceId: workspace(),
    actor: text("actor").notNull(),
    action: text("action").notNull(),
    detail: text("detail").notNull(),
  },
  (t) => [index("managed_workspace_history").on(t.workspaceId, t.createdAt)],
);

// The subscriber can disappear before a broadcast ever creates its run.
export const managedHolds = pgTable(
  "managed_holds",
  {
    workspaceId: workspace(),
    broadcastId: bigint("broadcastId", { mode: "number" })
      .notNull()
      .references(() => workflowBroadcasts.id, { onDelete: "cascade" }),
    subscriberId: bigint("subscriberId", { mode: "number" }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.broadcastId, t.subscriberId] }),
    index("managed_held").on(t.workspaceId),
  ],
);

// No foreign key to a workspace. These jobs and the completion record must survive deletion.
export const managedCleanup = pgTable(
  "managed_cleanup",
  {
    ...identity(),
    grant: text("grant").notNull().unique(),
    domain: text("domain").notNull(),
    workspace: text("workspace").notNull(),
    actor: text("actor").notNull(),
    attempts: integer("attempts").notNull().default(0),
    retryAt: time("retryAt").notNull().defaultNow(),
    completedAt: time("completedAt"),
    lastError: text("lastError"),
  },
  (t) => [index("managed_cleanup_due").on(t.completedAt, t.retryAt)],
);
export const managedThrottle = pgTable("managed_throttle", {
  scope: text("scope").primaryKey(),
  nextAt: time("nextAt").notNull(),
});
