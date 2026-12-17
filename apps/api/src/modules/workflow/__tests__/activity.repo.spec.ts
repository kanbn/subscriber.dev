import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { uuid_ossp } from "@electric-sql/pglite/contrib/uuid_ossp";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { it } from "vitest";

import type { dbClient } from "@subscriber.dev/db/client";
import * as logs from "@subscriber.dev/db/repository/requestLog.repo";
import * as workflows from "@subscriber.dev/db/repository/workflow.repo";
import * as runs from "@subscriber.dev/db/repository/workflowRun.repo";
import * as schema from "@subscriber.dev/db/schema";

it("filters activity before pagination and orders steps by their original position", async () => {
  const pg = new PGlite({ extensions: { uuid_ossp } });
  try {
    const client = drizzle(pg, { schema });
    await migrate(client, { migrationsFolder: "../../packages/db/migrations" });
    const db = client as unknown as dbClient;
    const [ws] = await db
      .insert(schema.workspaces)
      .values({ name: "Test", slug: "test" })
      .returning();
    assert(ws);
    const [env, other] = await db
      .insert(schema.environments)
      .values(
        ["one", "two"].map((slug) => ({
          workspaceId: ws.id,
          name: slug,
          slug,
        })),
      )
      .returning();
    assert(env);
    assert(other);
    const environmentId = env.id;
    const request = {
      environmentId,
      method: "POST",
      endpoint: "/workflows/trigger",
      status: 201,
    };
    await logs.record(db, request);
    await logs.record(db, { ...request, dashboard: false });
    await logs.record(db, { ...request, dashboard: true });
    await logs.record(db, { ...request, environmentId: other.id });
    assert.deepEqual(
      (
        await logs.list(db, environmentId, 1, 0, {
          includeDashboard: false,
          q: "TRIGGER",
        })
      ).map((x) => x.dashboard),
      [false],
    );
    assert.deepEqual(
      (
        await logs.list(db, environmentId, 1, 1, {
          includeDashboard: false,
          q: "201",
        })
      ).map((x) => x.dashboard),
      [null],
    );
    assert.equal(
      (await logs.list(db, environmentId, 10, 0, { q: "post" })).length,
      3,
    );
    assert.equal(
      (await logs.list(db, environmentId, 10, 0, { q: "%" })).length,
      0,
    );
    const [wf] = await db
      .insert(schema.workflows)
      .values({ environmentId, name: "Welcome", key: "sign-up" })
      .returning();
    const [sub] = await db
      .insert(schema.subscribers)
      .values({ environmentId, email: "hello@example.test" })
      .returning();
    assert(wf);
    assert(sub);
    const data = { environmentId, workflowId: wf.id, subscriberId: sub.id };
    const [run, older] = await db
      .insert(schema.workflowRuns)
      .values([
        { ...data, triggeredAt: new Date(2000) },
        { ...data, triggeredAt: new Date(1000) },
      ])
      .returning();
    assert(run);
    const created = await db
      .insert(schema.workflowRunSteps)
      .values(
        [2, 0, 1].map((stepOrder) => ({
          runId: run.id,
          stepOrder,
          type: "email",
          scheduledAt: new Date(),
          configSnapshot: {},
        })),
      )
      .returning();
    const first = created.find((s) => s.stepOrder === 0);
    assert(first);
    await runs.recordSentEmail(db, first.id, undefined, {
      encryptedSubject: "subject",
      encryptedHtml: "body",
      encryptedRecipient: "recipient",
    });
    const page = { limit: 1, offset: 0 };
    assert(older);
    const exact = { ...page, publicId: older.publicId };
    const matches = await runs.listRunsForEnvironment(db, environmentId, exact);
    assert.deepEqual(
      matches.map((item) => item.publicId),
      [older.publicId],
    );
    assert.deepEqual(
      await runs.listRunsForEnvironment(db, other.id, exact),
      [],
    );
    assert.deepEqual(
      await runs.listRunsForEnvironment(db, environmentId, {
        ...page,
        publicId: "missing",
      }),
      [],
    );
    const [row] = await workflows.listWorkflows(db, environmentId, page);
    assert.deepEqual(row.runs, [{ triggeredAt: new Date(2000) }]);
    for (const q of ["WELCOME", "sign-up", "hello@", "active"]) {
      const [result] = await runs.listRunsForEnvironment(db, environmentId, {
        ...page,
        q,
      });
      assert.deepEqual(
        result.steps.map((s) => s.sentEmail),
        [{ runStepId: first.id }, null, null],
      );
      assert.deepEqual(
        result.steps.map((s) => s.stepOrder),
        [0, 1, 2],
      );
    }
    assert.equal(
      (
        await runs.listRunsForEnvironment(db, other.id, {
          ...page,
          q: "welcome",
        })
      ).length,
      0,
    );
    const [detail] = await runs.listRunsForWorkflow(db, wf.id, page);
    assert.deepEqual(
      detail.steps.map((s) => s.stepOrder),
      [0, 1, 2],
    );
  } finally {
    await pg.close();
  }
}, 30000);
