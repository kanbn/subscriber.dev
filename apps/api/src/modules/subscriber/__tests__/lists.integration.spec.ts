import assert from "node:assert/strict";
import type { Queue } from "bullmq";
import { PGlite } from "@electric-sql/pglite";
import { uuid_ossp } from "@electric-sql/pglite/contrib/uuid_ossp";
import { desc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import type { dbClient } from "@subscriber.dev/db/client";
import { getDailyUnsubscribes } from "@subscriber.dev/db/repository/analytics.repo";
import * as imports from "@subscriber.dev/db/repository/importJob.repo";
import * as lists from "@subscriber.dev/db/repository/list.repo";
import * as people from "@subscriber.dev/db/repository/subscriber.repo";
import { importSubscribers } from "@subscriber.dev/db/repository/subscriberImport.repo";
import { createWorkflow } from "@subscriber.dev/db/repository/workflow.repo";
import { createWorkspace } from "@subscriber.dev/db/repository/workspace.repo";
import * as schema from "@subscriber.dev/db/schema";
import {
  createEmailUnsubscribeLink,
  createOneClickUnsubscribeUrl,
  verifyEmailUnsubscribeToken,
} from "@subscriber.dev/shared/utils";

import type { BillingService } from "../../billing/billing.service.js";
import { validateFile } from "../../imports/imports.processor.js";
import { resolveAudienceSubscriberIds } from "../../workflow/audienceQuery.js";
import { ListDispatch } from "../../workflow/listDispatch.js";
import { WorkflowService } from "../../workflow/workflow.service.js";
import { SubscriberService } from "../subscriber.service.js";

const pg = new PGlite({ extensions: { uuid_ossp } });
const db = drizzle(pg, { schema });
const client = db as unknown as dbClient;
let userId: number, env: number, other: number;
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "../../packages/db/migrations" });
  const [user] = await db
    .insert(schema.users)
    .values({ email: "owner@example.com", emailVerified: true })
    .returning();
  assert(user);
  userId = user.id;
  for (const name of ["one", "two"])
    await createWorkspace(client, userId, name);
  const environments = await db.select().from(schema.environments);
  assert(environments[0]);
  env = environments[0].id;
  assert(environments[1]);
  other = environments[1].id;
  vi.stubEnv("EMAIL_UNSUBSCRIBE_SECRET", "testing-secret");
  vi.stubEnv("NEXT_PUBLIC_BASE_URL", "https://example.test");
  vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", "https://api.example.test");
}, 30000);
afterAll(async () => {
  vi.unstubAllEnvs();
  await pg.close();
});
async function setup(name: string) {
  const email = name + "@example.com";
  const [person] = await db
    .insert(schema.subscribers)
    .values({ email, environmentId: env, externalId: name })
    .returning();
  assert(person);
  await people.createSubscriberPreferences(client, {
    subscriberId: person.id,
    email: true,
  });
  const list = await lists.save(client, env, {
    name,
    visible: true,
    description: "",
  });
  assert(list);
  const id = list.publicId;
  const set = (subscribed: boolean, revision?: string) =>
    lists.change(
      client,
      env,
      id,
      { externalId: name, channel: "email", subscribed, revision },
      "api",
    );
  const audience = () =>
    resolveAudienceSubscriberIds(client, env, { type: "optedIn", listId: id });
  return { person, email, id, set, audience };
}
it("keeps absent, subscribed and unsubscribed distinct and blocks stale sync after opt-out", async () => {
  const { person, id, set } = await setup("sync");
  expect(
    (await lists.subscriptions(client, env, person.id)).find(
      (l) => l.publicId === id,
    )?.subscribed,
  ).toBeNull();
  const first = await set(true);
  assert(typeof first !== "string");
  expect(await set(true)).toEqual(first);
  const off = await set(false);
  assert(typeof off !== "string");
  expect(await set(true)).toBe("conflict");
  expect(await set(true, first.revision)).toBe("conflict");
  expect(await set(true, off.revision)).toMatchObject({ subscribed: true });
  expect(await lists.history(client, env, person.id)).toHaveLength(3);
  expect(
    (await lists.all(client, env)).find((l) => l.publicId === id),
  ).toMatchObject({ subscribed: 1, unsubscribed: 0 });
  expect(
    (
      await people.listSubscribers(client, env, {
        limit: 10,
        offset: 0,
        listId: id,
      })
    ).map((p) => p.id),
  ).toEqual([person.id]);
});
it("scopes broadcasts, isolates environments, applies global consent and blocks archived delivery", async () => {
  const { person, id, set, audience } = await setup("target");
  expect(await audience()).toEqual([]);
  await set(true);
  expect(await audience()).toEqual([person.id]);
  expect(
    await lists.change(
      client,
      other,
      id,
      { externalId: "target", subscribed: false, channel: "email" },
      "api",
    ),
  ).toBe("missing");
  expect(await lists.archive(client, other, id)).toBeUndefined();
  await people.createSubscriberPreferences(client, {
    subscriberId: person.id,
    email: false,
  });
  expect(await audience()).toEqual([]);
  await people.createSubscriberPreferences(client, {
    subscriberId: person.id,
    email: true,
  });
  expect(await lists.eligible(client, env, id, person.id)).toBe(true);
  await lists.archive(client, env, id);
  expect(await lists.eligible(client, env, id, person.id)).toBe(false);
  expect(await set(true)).toBe("missing");
  expect(await audience()).toEqual([]);
  await expect(
    resolveAudienceSubscriberIds(client, env, {
      type: "or",
      clauses: [{ type: "optedIn", listId: id }, { type: "optedIn" }],
    }),
  ).rejects.toThrow(/one list/);
});
it("can import contacts without resetting list or global opt-outs", async () => {
  const { id, set, person, email } = await setup("csv");
  await set(false);
  const rows = [
    { email },
    { email: "fresh@example.com" },
    { email: "blocked@example.com", optOut: true },
  ];
  const { matches } = await importSubscribers(client, env, userId, rows);
  const result = await importSubscribers(
    client,
    env,
    userId,
    rows,
    matches.map((m) => m.publicId),
    matches.map((m) => m.revision ?? null),
    id,
  );
  expect(result.applied).toBe(true);
  expect(await lists.eligible(client, env, id, person.id)).toBe(false);
  expect(
    (await lists.all(client, env)).find((l) => l.publicId === id),
  ).toMatchObject({ subscribed: 1, unsubscribed: 1 });
});
it("limits footer and one-click opt-outs to the original list while old links remain global", async () => {
  const { person, id, set } = await setup("link");
  const otherList = await lists.save(client, env, {
    name: "private",
    visible: false,
    description: "",
  });
  assert(otherList);
  await lists.change(
    client,
    env,
    otherList.publicId,
    { subscriberId: person.publicId, channel: "email", subscribed: true },
    "dashboard",
  );
  expect(
    (await lists.subscriptions(client, env, person.id, true)).some(
      (l) => l.publicId === otherList.publicId,
    ),
  ).toBe(false);
  const cancel = vi.fn();
  const service = new SubscriberService({
    cancelPendingRunsForSubscriber: cancel,
  } as unknown as WorkflowService);
  await set(true);
  for (const link of [
    createEmailUnsubscribeLink,
    createOneClickUnsubscribeUrl,
  ]) {
    const url = await link(env, person.publicId, id);
    assert(url);
    const token = new URL(url).searchParams.get("token");
    assert(token);
    expect(await verifyEmailUnsubscribeToken(token)).toMatchObject({
      listId: id,
    });
    await service.unsubscribeByToken(client, token);
    expect(await lists.eligible(client, env, id, person.id)).toBe(false);
    expect(
      await lists.eligible(client, env, otherList.publicId, person.id),
    ).toBe(true);
    expect((await people.getLatestPreferences(client, person.id))?.email).toBe(
      true,
    );
  }
  expect(cancel).not.toHaveBeenCalled();
  const activity = await service.listSubscriberActivity(
    client,
    env,
    person.publicId,
    { limit: 10, offset: 0 },
  );
  expect(activity.activity).toContainEqual(
    expect.objectContaining({
      type: "list_unsubscribed",
      source: { name: "link", type: "list", publicId: id },
    }),
  );
  expect(
    await getDailyUnsubscribes(
      client,
      env,
      new Date(0),
      new Date(Date.now() + 10000),
    ),
  ).toEqual([expect.objectContaining({ total: 1 })]);
  const old = await createEmailUnsubscribeLink(env, person.publicId);
  assert(old);
  await service.unsubscribeByToken(
    client,
    new URL(old).searchParams.get("token") ?? "",
  );
  expect(cancel).toHaveBeenCalledOnce();
});

it("creates one list-triggered run per change and keeps consent scoped across delayed steps", async () => {
  const { id, person, set } = await setup("trigger");
  await createWorkflow(client, {
    environmentId: env,
    createdBy: userId,
    name: "Welcome",
    triggers: ["subscribed", "unsubscribed"].map((event) => ({
      source: "lists",
      event: event + ":" + id,
    })),
    steps: [
      {
        type: "email",
        delayMs: 10000,
        config: { subject: "Hello", body: "Welcome" },
      },
    ],
  });
  const queue = { add: vi.fn().mockResolvedValue({}) } as unknown as Queue;
  const workflows = new WorkflowService(
    queue,
    queue,
    queue,
    queue,
    {} as BillingService,
  );
  const worker = new ListDispatch(workflows);
  const first = await set(true);
  assert(typeof first !== "string");
  await set(true);
  await worker.dispatch(client);
  await worker.dispatch(client);
  const [step] = await db.select().from(schema.workflowRunSteps);
  assert(step);
  expect(step.configSnapshot).toMatchObject({
    listId: id,
    listRevision: first.revision,
    blockListEmail: false,
  });
  const off = await set(false);
  assert(typeof off !== "string");
  await worker.dispatch(client);
  expect(
    (await db.select().from(schema.workflowRunSteps)).map(
      (s) => s.configSnapshot.blockListEmail,
    ),
  ).toEqual([false, true]);
  await set(true, off.revision);
  expect(await lists.eligible(client, env, id, person.id, first.revision)).toBe(
    false,
  );
  await lists.archive(client, env, id);
  await worker.dispatch(client);
  expect(await db.select().from(schema.workflowRunSteps)).toHaveLength(2);
  expect(await lists.claim(client)).toEqual([]);
});

it("round-trips a list opt-out independently of global consent and refuses ambiguous mappings", async () => {
  const { person, id, set, email } = await setup("roundtrip");
  const { mapColumns, mappingIssues, parseContact } =
    await import("@subscriber.dev/shared/subscriberCsv");
  const file = mapColumns({
    headers: ["email", "listStatus", "subscribed"],
    rows: [],
    lines: [],
  });
  expect(file.fields).toEqual(["email", "listStatus", "subscribed"]);
  expect(
    mappingIssues({ ...file, fields: ["email", "skip", "subscribed"] }),
  ).not.toEqual([]);
  expect(parseContact(file.fields, [email, "", "yes"]).error).toBeTruthy();
  const parsed = parseContact(file.fields, [email, "unsubscribed", "yes"]);
  expect(parsed.data).toEqual({ email, listOptOut: true });
  await set(true);
  const write = async () => {
    const { matches } = await importSubscribers(client, env, userId, [
      parsed.data,
    ]);
    const result = await importSubscribers(
      client,
      env,
      userId,
      [parsed.data],
      [person.publicId],
      matches.map((m) => m.revision ?? null),
      id,
    );
    expect(result.applied).toBe(true);
  };
  await write();
  await write();
  expect(await lists.history(client, env, person.id)).toHaveLength(2);
  expect(await lists.exportPage(client, env, id, 0)).toEqual([
    expect.objectContaining({ subscribed: false, globalEmail: true, email }),
  ]);
});

it("keeps the primary list in a saved broadcast and respects additional audience filters", async () => {
  const { id, person, set } = await setup("campaign");
  await set(true);
  const queue = {} as Queue;
  const service = new WorkflowService(
    queue,
    queue,
    queue,
    queue,
    {} as BillingService,
  );
  const audience = { type: "optedIn" as const, listId: id };
  const draft = await service.createCampaign(client, env, userId, {
    name: "List campaign",
    subject: "Subject",
    body: "Hello",
    audience,
    send: false,
  });
  expect(draft.audience).toEqual(audience);
  const [email] = await db
    .select()
    .from(schema.workflowSteps)
    .where(eq(schema.workflowSteps.type, "email"))
    .orderBy(desc(schema.workflowSteps.id))
    .limit(1);
  expect(email.config.listId).toBe(id);
  expect(
    (
      await service.listBroadcastRecipients(client, env, audience, 20, 0)
    ).recipients.map((r) => r.publicId),
  ).toEqual([person.publicId]);
  expect(
    (
      await service.previewBroadcastAudience(client, env, {
        type: "and",
        clauses: [audience, { type: "tag", tag: "nonmember" }],
      })
    ).matchedCount,
  ).toBe(0);
  await set(false);
  expect(
    (await service.previewBroadcastAudience(client, env, audience))
      .matchedCount,
  ).toBe(0);
});

it("requires permission at import start and suppresses a new list-only opt-out without global permission", async () => {
  const { id, email } = await setup("staged");
  const [job] = await imports.reserve(client, {
    environmentId: env,
    createdBy: userId,
    filename: "list.csv",
    size: 80,
    fields: ["email", "listStatus"],
    listId: id,
  });
  assert(job);
  const checking = await imports.transition(client, job, "checking");
  assert(checking);
  const claimed = await imports.resetCheck(client, checking);
  assert(claimed);
  await validateFile(
    client,
    claimed,
    new Blob([
      "email,listStatus\n" +
        email +
        ",subscribed\nnew-list@example.com,unsubscribed\n",
    ]).stream(),
  );
  const ready = await imports.find(client, job.publicId);
  assert(ready);
  expect(ready.optedIn).toBe(0);
  expect(await imports.transition(client, ready, "importing")).toBeUndefined();
  const running = await imports.transition(
    client,
    ready,
    "importing",
    null,
    true,
  );
  assert(running);
  expect((await imports.applyNext(client, running))?.done).toBe(true);
  const rows = await lists.exportPage(client, env, id, 0);
  expect(rows).toContainEqual(
    expect.objectContaining({ email, subscribed: true, globalEmail: true }),
  );
  expect(rows).toContainEqual(
    expect.objectContaining({
      email: "new-list@example.com",
      subscribed: false,
      globalEmail: false,
    }),
  );
});

it("resolves list trigger labels and rejects activation of drafts targeting archived lists", async () => {
  const { id } = await setup("releases");
  const queue = { add: vi.fn() } as unknown as Queue;
  const service = new WorkflowService(
    queue,
    queue,
    queue,
    queue,
    {} as BillingService,
  );
  const environment = { id: env, publicId: "test" };
  const draft = await service.createWorkflow(client, environment, {
    type: "automation",
    name: "New releases",
    status: "draft",
    createdBy: userId,
    triggers: [{ source: "lists", event: "subscribed:" + id }],
    steps: [
      {
        type: "email",
        subject: "Hello",
        body: "Test",
        delayMs: 0,
        listId: id,
        layout: "default",
      },
    ],
  });
  expect(draft.triggers[0]).toMatchObject({
    active: true,
    label: "Subscribed to releases",
  });
  await lists.archive(client, env, id);
  const saved = await service.getWorkflow(client, environment, draft.publicId);
  expect(saved.triggers[0]).toMatchObject({
    active: false,
    label: "Archived list",
  });
  const activate = {
    status: "active" as const,
    updatedBy: userId,
    draftRevision: draft.draftRevision,
  };
  await expect(
    service.updateWorkflow(client, environment, draft.publicId, activate),
  ).rejects.toThrow(/active list/);
  await expect(
    service.updateWorkflow(client, environment, draft.publicId, {
      ...activate,
      triggers: [],
    }),
  ).rejects.toThrow(/active list/);
});
