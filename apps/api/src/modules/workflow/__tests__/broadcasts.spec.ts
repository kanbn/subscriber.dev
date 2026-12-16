import "reflect-metadata";

import assert from "node:assert/strict";
import type { Queue } from "bullmq";
import { PGlite } from "@electric-sql/pglite";
import { uuid_ossp } from "@electric-sql/pglite/contrib/uuid_ossp";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { it, vi } from "vitest";

import type { dbClient } from "@subscriber.dev/db/client";
import * as workflows from "@subscriber.dev/db/repository/workflow.repo";
import * as repo from "@subscriber.dev/db/repository/workflowBroadcast.repo";
import * as runs from "@subscriber.dev/db/repository/workflowRun.repo";
import * as schema from "@subscriber.dev/db/schema";
import { FREE_SENDS_PER_MONTH } from "@subscriber.dev/shared";
import { hasEmailBody } from "@subscriber.dev/shared/utils";

import { BillingService } from "../../billing/billing.service.js";
import {
  CreateBroadcastSchema,
  UpdateBroadcastSchema,
} from "../dto/broadcast.dto.js";
import { WorkflowService } from "../workflow.service.js";

it("distinguishes empty editor markup from image and template content", () => {
  assert.equal(hasEmailBody("<p>&nbsp;<br></p>"), false);
  assert.equal(hasEmailBody('<img src="https://example.org/email.png">'), true);
  assert.equal(hasEmailBody("{{ subscriber.firstName }}"), true);
});
it("rejects invalid draft edits and incomplete audience conditions", () => {
  for (const patch of [
    {},
    { send: true },
    { status: "draft" },
    { body: null },
    { audience: { type: "attribute", op: "equals", field: "plan" } },
  ]) {
    assert.equal(UpdateBroadcastSchema.safeParse(patch).success, false);
  }
});

it("migrates and enforces broadcast lifecycle and concurrency rules", async () => {
  const pg = new PGlite({ extensions: { uuid_ossp } });
  const client = drizzle(pg, { schema });
  const db = client as unknown as dbClient;
  try {
    await migrate(client, { migrationsFolder: "../../packages/db/migrations" });
    const [ws] = await db
      .insert(schema.workspaces)
      .values({ name: "test", slug: "test" })
      .returning();
    assert(ws);
    const [env] = await db
      .insert(schema.environments)
      .values({ workspaceId: ws.id, name: "test", slug: "test" })
      .returning();
    assert(env);
    const e = env.id;
    const billing = new BillingService();
    vi.spyOn(billing, "isEnabled").mockReturnValue(true);
    assert.deepEqual(await billing.broadcastPreflight(db, e, 5), {
      remainingSends: FREE_SENDS_PER_MONTH,
      planChange: null,
    });
    const add = vi.fn();
    const getJobState = vi.fn();
    const queue = { add, getJobState } as unknown as Queue;
    const service = new WorkflowService(queue, queue, queue, queue, {
      checkBroadcast: vi.fn(),
      broadcastPreflight: vi
        .fn()
        .mockResolvedValue({ planChange: null, remainingSends: null }),
    } as unknown as BillingService);
    const input = CreateBroadcastSchema.parse({
      name: "test",
      body: "body",
      subject: "subject",
      audience: { type: "optedIn" },
    });
    const audience = {
      type: "attribute",
      field: "plan",
      op: "equals",
      value: "pro",
    } as const;
    await db.insert(schema.subscribers).values(
      ["first", "second", "deleted", "free"].map((label) => ({
        email: label + "@example.org",
        environmentId: e,
        attributes: { plan: label === "free" ? "free" : "pro" },
        deletedAt: label === "deleted" ? new Date() : null,
      })),
    );
    for (const value of ["p_o", "%", "\\"]) {
      const filter = { ...audience, op: "contains" as const, value };
      assert.deepEqual(await service.previewBroadcastAudience(db, e, filter), {
        matchedCount: 0,
      });
      assert.deepEqual(
        (await service.listBroadcastRecipients(db, e, filter, 10, 0))
          .recipients,
        [],
      );
      assert.deepEqual(
        (await service.listBroadcastRecipients(db, e, audience, 10, 0, value))
          .recipients,
        [],
      );
    }
    assert.deepEqual(
      await service.previewBroadcastAudience(db, e, {
        ...audience,
        op: "contains",
        value: "PRO",
      }),
      { matchedCount: 2 },
    );
    const page = await service.listBroadcastRecipients(db, e, audience, 1, 0);
    assert.equal(page.hasMore, true);
    assert.equal(page.recipients[0]?.email, "second@example.org");
    assert.deepEqual(Object.keys(page.recipients[0] ?? {}).sort(), [
      "email",
      "firstName",
      "lastName",
      "name",
      "publicId",
    ]);
    const filtered = await service.listBroadcastRecipients(
      db,
      e,
      audience,
      1,
      0,
      "FIRST@",
    );
    assert.equal(filtered.hasMore, false);
    assert.equal(filtered.recipients[0]?.email, "first@example.org");
    assert.deepEqual(
      (await service.listBroadcastRecipients(db, e, audience, 20, 0, "free@"))
        .recipients,
      [],
    );
    const nextPage = await service.listBroadcastRecipients(
      db,
      e,
      audience,
      1,
      1,
    );
    assert.equal(nextPage.hasMore, false);
    assert.equal(nextPage.recipients[0]?.email, "first@example.org");
    assert.deepEqual(await service.previewBroadcastAudience(db, e, audience), {
      matchedCount: 2,
    });
    assert.deepEqual(
      await service.listBroadcastRecipients(db, e + 1, audience, 20, 0),
      { recipients: [], hasMore: false },
    );
    await assert.rejects(
      service.createCampaign(db, e, null, {
        ...input,
        send: true,
        body: "<p>&nbsp;</p>",
      }),
      { status: 400 },
    );
    const draft = () => service.createCampaign(db, e, null, input);
    const attempt = {
      ...input,
      idempotencyKey: "retry",
      sendOverHours: 1.5,
      replyTo: "hello@example.org",
    };
    const removed = await service.createCampaign(db, e, null, attempt);
    assert.deepEqual(
      await service.createCampaign(db, e, null, attempt),
      removed,
    );
    await assert.rejects(
      service.createCampaign(db, e, null, { ...attempt, body: "different" }),
      { status: 409 },
    );
    await service.editCampaign(db, e, removed.publicId, null, {
      subject: "changed",
    });
    await assert.rejects(service.createCampaign(db, e, null, attempt), {
      status: 409,
    });
    await service.deleteCampaign(db, e, removed.publicId, null);
    await assert.rejects(service.sendCampaign(db, e, removed.publicId), {
      status: 404,
    });
    const partial = CreateBroadcastSchema.parse({
      ...input,
      subject: "",
      body: "",
    });
    const unfinished = await service.createCampaign(db, e, null, partial);
    await assert.rejects(
      service.createCampaign(db, e, null, { ...partial, send: true }),
      { status: 400 },
    );
    await service.editCampaign(db, e, unfinished.publicId, null, {
      subject: "Ready",
      body: " ",
    });
    await assert.rejects(service.sendCampaign(db, e, unfinished.publicId), {
      status: 400,
    });
    await service.deleteCampaign(db, e, unfinished.publicId, null);
    const first = await draft();
    assert.equal(first.status, "draft");
    assert.equal(add.mock.calls.length, 0);
    const id = first.publicId;
    assert.equal(
      (await service.editCampaign(db, e, id, null, { subject: "new" })).subject,
      "new",
    );
    await assert.rejects(
      service.editCampaign(db, e, id, null, {
        subject: "stale",
        expectedRevision: first.revision,
      }),
      { status: 409 },
    );
    await assert.rejects(
      service.sendCampaign(db, e, id, {
        expectedRevision: first.revision,
      }),
      { status: 409 },
    );
    await assert.rejects(
      service.sendCampaign(db, e, id, { expectedMatchedCount: 1 }),
      { status: 409 },
    );
    assert.deepEqual(await service.previewCampaign(db, e, id), {
      matchedCount: 0,
      revision: first.revision + 1,
      planChange: null,
      remainingSends: null,
    });
    assert.equal(
      (await workflows.listWorkflows(db, e, { limit: 20, offset: 0 })).length,
      0,
    );
    // Search only automations, even when an underlying broadcast has the same name.
    await db.insert(schema.workflows).values([
      { environmentId: e, key: "welcome_v2", name: "Test" },
      { environmentId: e, key: "welcome-v2", name: "Welcome" },
      {
        environmentId: e,
        key: "welcome-old",
        name: "Test",
        deletedAt: new Date(),
      },
    ]);
    const searchWorkflows = async (q: string, offset = 0) =>
      (await workflows.listWorkflows(db, e, { limit: 1, offset, q })).map(
        (row) => row.key,
      );
    assert.deepEqual(await searchWorkflows("TEST"), ["welcome_v2"]);
    assert.deepEqual(await searchWorkflows("test", 1), []);
    assert.deepEqual(await searchWorkflows("WELCOME_v2"), ["welcome_v2"]);
    assert.deepEqual(await searchWorkflows("welcome", 1), ["welcome-v2"]);
    assert.deepEqual(await searchWorkflows("%"), []);
    await assert.rejects(service.getCampaign(db, e + 1, id), { status: 404 });
    const sent = await Promise.allSettled([
      service.sendCampaign(db, e, id),
      service.sendCampaign(db, e, id),
    ]);
    assert.equal(sent.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(add.mock.calls.length, 1);
    await assert.rejects(service.deleteCampaign(db, e, id, null), {
      status: 409,
    });
    await assert.rejects(
      service.editCampaign(db, e, id, null, { subject: "after" }),
      { status: 409 },
    );
    await service.pauseBroadcast(db, e, id);
    await assert.rejects(service.deleteCampaign(db, e, id, null), {
      status: 409,
    });
    add.mockRejectedValueOnce(new Error("queue offline"));
    await service.resumeBroadcast(db, e, id);
    const resume = (await repo.pendingResumes(db)).at(0);
    assert(resume?.token);
    const resumed = await service.resumeBroadcast(db, e, id);
    assert.equal(resumed.status, "pending");
    assert.deepEqual(await repo.pendingResumes(db), [resume]);
    await service.pauseBroadcast(db, e, id);
    await service.resumeBroadcast(db, e, id);
    await repo.finishResume(db, resume.id, resume.token);
    const later = (await repo.pendingResumes(db)).at(0);
    assert(later?.token && later.token !== resume.token);
    await repo.finishResume(db, later.id, later.token);
    assert.deepEqual(await repo.pendingResumes(db), []);
    await service.cancelBroadcast(db, e, id);
    await service.deleteCampaign(db, e, id, null);
    await assert.rejects(service.getCampaign(db, e, id), { status: 404 });
    const next = await draft();
    const results = await Promise.allSettled([
      service.sendCampaign(db, e, next.publicId),
      service.deleteCampaign(db, e, next.publicId, null),
    ]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    const instant = await service.createCampaign(db, e, null, {
      ...input,
      send: true,
      idempotencyKey: "once",
    });
    await assert.rejects(
      service.createCampaign(db, e, null, {
        ...input,
        send: true,
        idempotencyKey: "once",
      }),
      { status: 409 },
    );
    const row = await repo.getEnvironmentBroadcastByPublicId(
      db,
      e,
      instant.publicId,
    );
    assert(row);
    assert.deepEqual(await repo.getDispatchAudience(db, row.id), []);
    await repo.markBroadcastDispatched(db, row.id, 0);
    assert.equal(
      (await service.getCampaign(db, e, instant.publicId)).status,
      "completed",
    );
    await service.deleteCampaign(db, e, instant.publicId, null);
    assert.equal(
      (
        await service.listEnvironmentBroadcasts(db, e, { limit: 20, offset: 0 })
      ).broadcasts.some((b) => b.publicId === id),
      false,
    );
    add.mockRejectedValueOnce(new Error("queue offline"));
    const delayed = await service.createCampaign(db, e, null, {
      ...input,
      send: true,
    });
    const pending = await repo.pendingDispatches(db);
    assert.equal(pending.length, 1);
    assert(pending[0]);
    await service.dispatchCampaign(db, pending[0].id);
    assert.deepEqual(await repo.pendingDispatches(db), []);
    assert.equal(
      (await service.getCampaign(db, e, delayed.publicId)).status,
      "pending",
    );
    const dispatchId = pending[0].id;
    await db
      .update(schema.broadcastDispatches)
      .set({ enqueuedAt: sql`now() - interval '5 minutes'` })
      .where(eq(schema.broadcastDispatches.broadcastId, dispatchId));
    assert(
      (await repo.pendingDispatches(db)).some((item) => item.id === dispatchId),
    );
    getJobState
      .mockResolvedValueOnce("active")
      .mockResolvedValueOnce("unknown")
      .mockResolvedValueOnce("failed");
    add.mockClear();
    await service.recoverDispatch(db, dispatchId);
    assert.equal(add.mock.calls.length, 0);
    await service.recoverDispatch(db, dispatchId);
    assert.equal(add.mock.calls.length, 1);
    await service.recoverDispatch(db, dispatchId);
    assert.equal(
      (await service.getCampaign(db, e, delayed.publicId)).status,
      "failed",
    );
    await repo.markBroadcastDispatched(db, dispatchId, 1);
    assert.equal(
      (await service.getCampaign(db, e, delayed.publicId)).status,
      "failed",
    );
    const [subscriber] = await db
      .insert(schema.subscribers)
      .values({
        environmentId: e,
        email: "test@example.org",
        attributes: { test: "yes" },
      })
      .returning();
    assert(subscriber);
    const live = await service.createCampaign(db, e, null, {
      ...input,
      send: true,
      audience: { type: "attribute", field: "test", op: "exists" },
    });
    const campaign = await repo.getEnvironmentBroadcastByPublicId(
      db,
      e,
      live.publicId,
    );
    assert(campaign);
    assert.deepEqual(await repo.getDispatchAudience(db, campaign.id), [
      subscriber.id,
    ]);
    await repo.markBroadcastDispatched(db, campaign.id, 1);
    await assert.rejects(service.deleteCampaign(db, e, live.publicId, null), {
      status: 409,
    });
    const [step] = await workflows.listStepsForWorkflow(
      db,
      campaign.workflowId,
    );
    assert(step);
    const { runSteps } = await runs.createRunWithSteps(db, {
      environmentId: e,
      workflowId: campaign.workflowId,
      broadcastId: campaign.id,
      subscriberId: subscriber.id,
      payload: null,
      createdBy: null,
      steps: [
        {
          stepId: step.id,
          stepOrder: 0,
          type: "email",
          configSnapshot: step.config,
          scheduledAt: new Date(),
        },
      ],
    });
    assert(runSteps[0]);
    const stepId = runSteps[0].id;
    const history = await service.listRunsForEnvironment(db, e, {
      limit: 20,
      offset: 0,
    });
    assert(history.runs[0] && "broadcast" in history.runs[0]);
    assert.deepEqual(history.runs[0].broadcast, {
      publicId: live.publicId,
      name: input.name,
    });
    assert(!("workflow" in history.runs[0]));
    await service.pauseBroadcast(db, e, live.publicId);
    assert.equal((await repo.beginDelivery(db, stepId)).state, "hold");
    await service.resumeBroadcast(db, e, live.publicId);
    const claims = await Promise.all([
      repo.beginDelivery(db, stepId),
      repo.beginDelivery(db, stepId),
    ]);
    const owner = claims.find((c) => c.state === "send");
    assert(owner);
    assert.equal(claims.filter((c) => c.state === "busy").length, 1);
    await repo.finishDelivery(db, stepId, "wrong-owner");
    assert.equal((await repo.beginDelivery(db, stepId)).state, "busy");
    await service.cancelBroadcast(db, e, live.publicId);
    await assert.rejects(service.deleteCampaign(db, e, live.publicId, null), {
      status: 409,
    });
    const receipt = {
      token: owner.token,
      providerMessageId: "accepted",
      sentAt: new Date().toISOString(),
    };
    await repo.saveAcceptedDelivery(db, stepId, { ...receipt, token: "other" });
    await assert.rejects(service.deleteCampaign(db, e, live.publicId, null), {
      status: 409,
    });
    await repo.saveAcceptedDelivery(db, stepId, receipt);
    await repo.saveAcceptedDelivery(db, stepId, receipt);
    assert.equal(
      (await service.getCampaign(db, e, live.publicId)).sentCount,
      1,
    );
    assert.equal(
      (await runs.getRunStepById(db, stepId))?.providerMessageId,
      "accepted",
    );
    await service.deleteCampaign(db, e, live.publicId, null);
    const failed = await service.createCampaign(db, e, null, {
      ...input,
      send: true,
      audience: { type: "attribute", field: "test", op: "exists" },
    });
    const rowFailed = await repo.getEnvironmentBroadcastByPublicId(
      db,
      e,
      failed.publicId,
    );
    assert(rowFailed);
    await repo.markBroadcastDispatched(db, rowFailed.id, 1);
    await Promise.all([
      repo.recordSetupFailure(db, rowFailed.id, subscriber.id),
      repo.recordSetupFailure(db, rowFailed.id, subscriber.id),
    ]);
    const detail = await service.getCampaign(db, e, failed.publicId);
    assert.equal(detail.status, "completed");
    assert.equal(detail.failedCount, 1);
    assert.equal(
      (
        await service.listEnvironmentBroadcasts(db, e, { limit: 20, offset: 0 })
      ).broadcasts.find((b) => b.publicId === failed.publicId)?.status,
      "completed",
    );
    await assert.rejects(
      runs.createRunWithSteps(db, {
        environmentId: e,
        workflowId: rowFailed.workflowId,
        broadcastId: rowFailed.id,
        subscriberId: subscriber.id,
        payload: null,
        createdBy: null,
        steps: [],
      }),
      runs.BroadcastStoppedError,
    );
    await service.deleteCampaign(db, e, failed.publicId, null);
  } finally {
    await pg.close();
  }
}, 30000);
