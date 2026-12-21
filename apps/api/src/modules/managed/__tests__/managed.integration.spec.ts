import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { uuid_ossp } from "@electric-sql/pglite/contrib/uuid_ossp";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";

import type { dbClient } from "@subscriber.dev/db/client";
import type { EnvironmentForUser } from "@subscriber.dev/db/repository/subscriber.repo";
import * as dbClientModule from "@subscriber.dev/db/client";
import * as lists from "@subscriber.dev/db/repository/list.repo";
import * as managed from "@subscriber.dev/db/repository/managedSending.repo";
import { createWorkflow } from "@subscriber.dev/db/repository/workflow.repo";
import * as campaigns from "@subscriber.dev/db/repository/workflowBroadcast.repo";
import {
  createWorkspace,
  deleteAsAdmin,
} from "@subscriber.dev/db/repository/workspace.repo";
import * as schema from "@subscriber.dev/db/schema";

import type { User } from "../../../common/interfaces/user.interface.js";
import { IntegrationsService } from "../../integrations/integrations.service.js";
import { sendWithIntegrations } from "../../workflow/sendEmailStep.js";
import { ManagedController } from "../managed.controller.js";

const pg = new PGlite({ extensions: { uuid_ossp } });
const db = drizzle(pg, { schema });
const client = db as unknown as dbClient;
let user: number;
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "../../packages/db/migrations" });
  const [row] = await db
    .insert(schema.users)
    .values({ email: "admin@example.com", emailVerified: true })
    .returning();
  assert(row);
  user = row.id;
  vi.stubEnv(
    "MANAGED_SES_TOPIC_ARN",
    "arn:aws:sns:us-east-1:123456789012:managed",
  );
  vi.stubEnv("MANAGED_SES_ACCESS_KEY_ID", "example");
  vi.stubEnv("MANAGED_SES_SECRET_ACCESS_KEY", "example");
}, 30000);
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await pg.close();
});
async function setup(name: string, limit = 20) {
  const { workspace, environment } = await createWorkspace(client, user, name);
  const [env] = await db
    .select()
    .from(schema.environments)
    .where(eq(schema.environments.publicId, environment.publicId));
  assert(env);
  const domain = name + ".example.com";
  const admin = (args: Parameters<typeof managed.operate>[3]) =>
    managed.operate(client, workspace.publicId, "support", args);
  const input = {
    fromEmail: "hello@" + domain,
    fromName: "Example",
    replyTo: null,
  };
  const enable = () =>
    admin({
      action: "enable",
      environment: environment.publicId,
      domain,
      limit,
    });
  const save = () => managed.sender(client, env.id, user, input);
  async function verify() {
    const row = await managed.get(client, env.id);
    assert(row);
    return managed.checked(
      client,
      env.id,
      row.domain.publicId,
      [],
      "found",
      true,
    );
  }
  async function active() {
    await enable();
    expect(await save()).toBe(true);
    expect(await verify()).toBe(true);
  }
  return {
    workspace,
    workspaceId: env.workspaceId,
    env: env.id,
    domain,
    enable,
    active,
    save,
    verify,
    admin,
    input,
    environment,
  };
}
it("requires explicit support approval, exact domain, verification and an exclusive provider", async () => {
  const x = await setup("onboarding");
  const y = await setup("separate");
  expect(await managed.status(client, x.env)).toEqual({ status: "unapproved" });
  expect(await x.save()).toBe(false);
  await expect(
    x.admin({
      action: "enable",
      environment: y.environment.publicId,
      domain: x.domain,
      limit: 20,
    }),
  ).rejects.toThrow("Unknown environment");
  await x.enable();
  expect(await managed.sender(client, x.env, user, y.input)).toBe(false);
  await db
    .insert(schema.environmentIntegrations)
    .values({ environmentId: x.env, type: "smtp", config: {}, priority: 1 });
  expect(await x.save()).toBe(false);
  await db
    .delete(schema.environmentIntegrations)
    .where(eq(schema.environmentIntegrations.environmentId, x.env));
  expect(await x.save()).toBe(true);
  expect(await managed.reserve(client, x.env, "email", 5)).toBe("unavailable");
  expect(await managed.due(client)).toContainEqual({ environmentId: x.env });
  await x.verify();
  expect(await managed.status(client, x.env)).toMatchObject({
    status: "active",
    domain: x.domain,
  });
  const service = new IntegrationsService();
  await expect(service.delete(client, x.env, "managed")).rejects.toThrow(
    /support/,
  );
  await expect(service.setPrimary(client, x.env, "managed")).rejects.toThrow(
    /support/,
  );
  await expect(
    service.upsert(client, x.env, "managed", {}, user),
  ).rejects.toThrow(/Unknown/);
  await x.admin({ action: "suspend" });
  expect(await x.save()).toBe(false);
  expect(await x.verify()).toBe(false);
  expect(await managed.reserve(client, x.env, "email", 5)).toBe("unavailable");
  await x.admin({ action: "release", environment: x.environment.publicId });
  expect(await managed.status(client, x.env)).toEqual({ status: "unapproved" });
});
it("serializes quota, rate limits and late feedback across concurrent sends", async () => {
  const x = await setup("quota", 1);
  await x.active();
  const rows = await Promise.all(
    ["a", "b"].map((address) => managed.reserve(client, x.env, address, 5)),
  );
  expect(rows).toContain("limit");
  const accepted = rows.find((r) => typeof r === "object");
  assert(accepted && typeof accepted === "object");
  await managed.complete(client, accepted.reference, {
    rejectedAt: new Date(),
  });
  const sent = await managed.reserve(client, x.env, "test", 5);
  assert(typeof sent === "object");
  await managed.complete(client, sent.reference, { messageId: "one" });
  await x.admin({ action: "set-limit", limit: 100 });
  expect(await managed.reserve(client, x.env, "another", 1)).toBeGreaterThan(0);
  expect(
    await managed.feedback(
      client,
      sent.reference,
      "incorrect",
      "complaint",
      "spam",
    ),
  ).toBe("unknown");
  expect(
    await managed.feedback(client, sent.reference, "one", "hard", "bounce"),
  ).toBe("recorded");
  expect(await managed.reserve(client, x.env, "test", 5)).toBe("suppressed");
  expect(
    await managed.feedback(client, sent.reference, "one", "complaint", "spam"),
  ).toBe("recorded");
  expect(
    await managed.feedback(client, sent.reference, "one", "complaint", "spam"),
  ).toBe("duplicate");
  expect(await managed.status(client, x.env)).toMatchObject({
    status: "suspended",
    used: 1,
  });
  await x.admin({ action: "resume" });
  expect(await managed.reserve(client, x.env, "test", 5)).toBe("suppressed");
});
it("routes verified tests to the tenant, strips secrets and never falls back or retries ambiguity", async () => {
  const x = await setup("routing");
  await x.active();
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ MessageId: "two" }))
    .mockRejectedValue(new Error("timeout"));
  vi.stubGlobal("fetch", fetch);
  const message = {
    to: "verified@example.com",
    subject: "test",
    html: "<p>test</p>",
    text: "test",
  };
  const send = (testRecipient?: string) =>
    sendWithIntegrations(client, x.env, message, { testRecipient });
  await expect(send("stranger@example.com")).rejects.toThrow(/verified/);
  await expect(send()).rejects.toThrow(/verified/);
  expect(fetch).not.toHaveBeenCalled();
  expect(await send(message.to)).toBe("two");
  const request = fetch.mock.calls[0]?.[0] as Request;
  const payload = (await request.json()) as { TenantName: string };
  expect(payload.TenantName).toMatch(/^managed-/);
  expect(payload).toMatchObject({
    FromEmailAddress: "Example <hello@routing.example.com>",

    ConfigurationSetName: payload.TenantName,
  });
  await expect(send(message.to)).rejects.toThrow(/unavailable/);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(await managed.status(client, x.env)).toMatchObject({ used: 2 });
});
it("rechecks membership before delivery and applies permanent bounce suppression", async () => {
  const x = await setup("consent");
  await x.active();
  const { workflow } = await createWorkflow(client, {
    environmentId: x.env,
    name: "test",
    steps: [],
    createdBy: user,
  });
  const [person] = await db
    .insert(schema.subscribers)
    .values({ environmentId: x.env, email: "reader@example.com" })
    .returning();
  assert(person.email);
  const key = managed.recipientKey(person.email);
  const list = await lists.save(client, x.env, {
    name: "news",
    description: "",
    visible: true,
  });
  assert(list);
  const campaign = await campaigns.createCampaign(
    client,
    x.env,
    user,
    content,
    [person.id],
  );
  const [run] = await db
    .insert(schema.workflowRuns)
    .values({
      workflowId: workflow.id,
      broadcastId: campaign.id,
      subscriberId: person.id,
      environmentId: x.env,
    })
    .returning();
  assert(run);
  const [step] = await db
    .insert(schema.workflowRunSteps)
    .values({
      runId: run.id,
      stepOrder: 0,
      type: "email",
      configSnapshot: { listId: list.publicId },
      scheduledAt: new Date(),
    })
    .returning();
  assert(step);
  const reserve = () => managed.reserve(client, x.env, key, 5, step.id);
  await db
    .insert(schema.subscriberPreferences)
    .values({ subscriberId: person.id, email: true, version: 1 });
  expect(await reserve()).toBe("consent");
  await lists.change(
    client,
    x.env,
    list.publicId,
    { subscriberId: person.publicId, channel: "email", subscribed: true },
    "api",
  );
  expect(await managed.capacity(client, x.env)).toBe(19);
  const first = await reserve();
  assert(typeof first === "object");
  expect(await managed.status(client, x.env)).toMatchObject({
    reserved: 0,
    used: 1,
  });
  await managed.complete(client, first.reference, { rejectedAt: new Date() });
  expect(await managed.status(client, x.env)).toMatchObject({
    reserved: 1,
    used: 0,
  });
  const result = await reserve();
  assert(typeof result === "object");
  expect(await reserve()).toBe("duplicate");
  expect(
    await managed.feedback(client, result.reference, "three", "hard", "bounce"),
  ).toBe("retry");
  await db
    .update(schema.workflowRunSteps)
    .set({ status: "sent" })
    .where(eq(schema.workflowRunSteps.id, step.id));
  expect(
    await managed.feedback(client, result.reference, "three", "hard", "bounce"),
  ).toBe("recorded");
  expect(
    await db
      .select()
      .from(schema.subscriberPreferences)
      .where(eq(schema.subscriberPreferences.subscriberId, person.id)),
  ).toContainEqual(expect.objectContaining({ email: false, version: 2 }));
});

it("allows an admin to configure only the approved sender and rejects unapproved environments before contacting SES", async () => {
  const x = await setup("permissions");
  vi.spyOn(dbClientModule, "createDrizzleClient").mockReturnValue(client);
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const [env] = await db
    .select()
    .from(schema.environments)
    .where(eq(schema.environments.id, x.env));
  assert(env);
  const controller = new ManagedController();
  const owner = { id: user, publicId: "owner" } as User;
  const member = { id: user + 1, publicId: "member" } as User;
  const target: EnvironmentForUser = env;
  await expect(controller.save(target, owner, x.input)).rejects.toThrow(
    /support/,
  );
  await x.enable();
  expect(await controller.status(target, member)).toMatchObject({
    canManage: false,
  });
  expect(await controller.status(target, owner)).toMatchObject({
    canManage: true,
  });
  await expect(controller.save(target, member, x.input)).rejects.toThrow(
    /admin/,
  );
  await expect(controller.verify(target, member)).rejects.toThrow(/admin/);
  await expect(
    controller.save(target, owner, {
      ...x.input,
      fromEmail: "test@other.example.com",
    }),
  ).rejects.toThrow(/approved domain/);
  expect(fetch).not.toHaveBeenCalled();
});
it("pauses sending after a burst of hard bounces and blocks stale verification", async () => {
  const x = await setup("reputation");
  await x.active();
  for (let index = 0; index < 5; index++) {
    const sent = await managed.reserve(client, x.env, String(index), 10);
    assert(typeof sent === "object");
    await managed.feedback(
      client,
      sent.reference,
      "bb" + index,
      "hard",
      "permanent",
    );
  }
  expect(await managed.status(client, x.env)).toMatchObject({
    status: "suspended",
  });
  await x.admin({ action: "resume" });
  await db
    .update(schema.managedDomains)
    .set({ verifiedAt: new Date(0) })
    .where(eq(schema.managedDomains.environmentId, x.env));
  expect(await managed.reserve(client, x.env, "fresh", 10)).toBe("unavailable");
});

const content = {
  name: "news",
  audience: {},
  sendOverMs: null,
  email: { subject: "news", body: "text", layout: "plain" },
};
it("holds capacity across campaigns, rolls back a draft on conflict and releases on cancellation", async () => {
  const x = await setup("holds", 2);
  await x.active();
  const results = await Promise.allSettled(
    [1, 2].map(() =>
      campaigns.createCampaign(client, x.env, user, content, [1, 2]),
    ),
  );
  expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
  const ok = results.find((r) => r.status === "fulfilled");
  assert(ok?.status === "fulfilled");
  expect(await managed.capacity(client, x.env)).toBe(0);
  expect(await managed.reserve(client, x.env, "extra", 10)).toBe("limit");
  const draft = await campaigns.createCampaign(client, x.env, user, content);
  await expect(campaigns.sendDraft(client, draft, [3])).rejects.toBeInstanceOf(
    managed.CapacityExceeded,
  );
  await db
    .update(schema.workflowBroadcasts)
    .set({ status: "cancelled" })
    .where(eq(schema.workflowBroadcasts.id, ok.value.id));
  await managed.pruneHolds(client);
  expect(await campaigns.sendDraft(client, draft, [3])).toBe(true);
  expect(await managed.capacity(client, x.env)).toBe(1);
});
it("checks current admin role even for the original creator", async () => {
  const x = await setup("roles");
  const [other] = await db
    .insert(schema.users)
    .values({ email: "second@example.com", emailVerified: true })
    .returning();
  assert(other);
  await db
    .insert(schema.workspaceMembers)
    .values({ workspaceId: x.workspaceId, userId: other.id, role: "admin" });
  await db
    .update(schema.workspaceMembers)
    .set({ role: "member" })
    .where(eq(schema.workspaceMembers.workspaceId, x.workspaceId));
  await db
    .update(schema.workspaceMembers)
    .set({ role: "admin" })
    .where(eq(schema.workspaceMembers.userId, other.id));
  await x.enable();
  expect(await x.save()).toBe(false);
  expect(await managed.sender(client, x.env, other.id, x.input)).toBe(true);
});
it("preserves fresh verification only on temporary failures", async () => {
  const x = await setup("transient");
  await x.active();
  const row = await managed.get(client, x.env);
  assert(row);
  await managed.checkFailed(client, row.domain.publicId);
  expect(await managed.status(client, x.env)).toMatchObject({
    checkFailed: true,
    status: "active",
  });
  await managed.checked(client, x.env, row.domain.publicId, [], "found", false);
  expect(await managed.status(client, x.env)).toMatchObject({
    checkFailed: false,
    status: "pending",
  });
  expect(await managed.capacity(client, x.env)).toBe(0);
});
it("persists cleanup after workspace deletion and leases each job once", async () => {
  const x = await setup("cleanup");
  await x.active();
  await db
    .insert(schema.workspaceBilling)
    .values({ workspaceId: x.workspaceId, stripeCustomerId: "test-cleanup" });
  await expect(
    deleteAsAdmin(client, x.workspace.publicId, user, () =>
      Promise.reject(new Error("billing offline")),
    ),
  ).rejects.toThrow("billing offline");
  expect(
    await db
      .select()
      .from(schema.managedCleanup)
      .where(eq(schema.managedCleanup.domain, x.domain)),
  ).toHaveLength(0);
  expect(
    await deleteAsAdmin(client, x.workspace.publicId, user, () =>
      Promise.resolve(),
    ),
  ).toBe("deleted");
  await db
    .update(schema.managedCleanup)
    .set({ retryAt: new Date(0) })
    .where(eq(schema.managedCleanup.domain, x.domain));
  const job = await managed.claimCleanup(client);
  assert(job);
  expect(job.domain).toBe(x.domain);
  expect(await managed.claimCleanup(client)).toBeUndefined();
  await managed.finishCleanup(client, job, true);
  const [done] = await db
    .select()
    .from(schema.managedCleanup)
    .where(eq(schema.managedCleanup.id, job.id));
  expect(done.completedAt).toBeTruthy();
});
it("coordinates SES management requests across clients", async () => {
  expect(await managed.managementDelay(client, "action")).toBe(0);
  expect(await managed.managementDelay(client, "action")).toBeGreaterThan(0);
  expect(await managed.managementDelay(client, "other")).toBe(0);
});
