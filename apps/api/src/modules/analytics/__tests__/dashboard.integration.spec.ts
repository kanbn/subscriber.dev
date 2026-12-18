import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { uuid_ossp } from "@electric-sql/pglite/contrib/uuid_ossp";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { expect, it, vi } from "vitest";

import type { dbClient } from "@subscriber.dev/db/client";
import * as schema from "@subscriber.dev/db/schema";

import { AnalyticsService } from "../analytics.service.js";

it("compares equal UTC windows and distinguishes untracked days from zero opt-outs", async () => {
  const pg = new PGlite({ extensions: { uuid_ossp } });
  try {
    const db = drizzle(pg, { schema });
    await migrate(db, { migrationsFolder: "../../packages/db/migrations" });
    const [ws] = await db
      .insert(schema.workspaces)
      .values({ name: "Test", slug: "test" })
      .returning();
    assert(ws);
    const [env] = await db
      .insert(schema.environments)
      .values({
        workspaceId: ws.id,
        name: "Test",
        slug: "test",
        unsubscribeTrackingStartedAt: new Date("2026-01-01T10:00Z"),
      })
      .returning();
    assert(env);
    const environmentId = env.id;
    const [wf] = await db
      .insert(schema.workflows)
      .values({ environmentId, name: "Test", key: "test" })
      .returning();
    const [sub] = await db
      .insert(schema.subscribers)
      .values({
        environmentId,
        email: "test@example.com",
        createdAt: new Date("2025-12-01"),
      })
      .returning();
    assert(wf);
    assert(sub);
    const [run] = await db
      .insert(schema.workflowRuns)
      .values({ environmentId, workflowId: wf.id, subscriberId: sub.id })
      .returning();
    assert(run);
    const now = new Date("2026-01-02T13:00Z");
    await db.insert(schema.workflowRunSteps).values(
      [
        "2025-12-28T00:00Z",
        "2025-12-30T12:59Z",
        "2025-12-30T13:00Z",
        "2025-12-30T23:59Z",
        "2025-12-31T00:00Z",
        "2026-01-02T13:00Z",
      ].map((date, stepOrder) => ({
        runId: run.id,
        stepOrder,
        type: "email",
        configSnapshot: {},
        scheduledAt: new Date(date),
        sentAt: new Date(date),
        status: "sent" as const,
      })),
    );
    await db.insert(schema.subscriberPreferences).values(
      [true, true, false].map((fromUnsubscribeLink, i) => ({
        subscriberId: sub.id,
        email: false,
        version: i + 1,
        fromUnsubscribeLink,
        createdAt: new Date(
          i === 2 ? "2026-01-02T11:00Z" : "2026-01-01T12:00Z",
        ),
      })),
    );
    vi.useFakeTimers({ toFake: ["Date"] }).setSystemTime(now);
    const result = await new AnalyticsService().getDashboardAnalytics(
      db as unknown as dbClient,
      environmentId,
      3,
    );
    expect(result.previousSent).toBe(2);
    expect(result.activity.map((row) => row.sent)).toEqual([1, 0, 0]);
    expect(result.activity.map((row) => row.unsubscribed)).toEqual([
      null,
      1,
      0,
    ]);
  } finally {
    vi.useRealTimers();
    await pg.close();
  }
}, 30000);
