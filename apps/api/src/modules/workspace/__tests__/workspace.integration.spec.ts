import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { uuid_ossp } from "@electric-sql/pglite/contrib/uuid_ossp";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import type { dbClient } from "@subscriber.dev/db/client";
import type { Stripe } from "@subscriber.dev/stripe";
import * as schema from "@subscriber.dev/db/schema";
import { createStripeClient } from "@subscriber.dev/stripe";

import { track } from "../../../posthog.js";
import { CreateWorkspaceSchema } from "../dto/create-workspace.dto.js";
import { WorkspaceService } from "../workspace.service.js";

vi.mock("@subscriber.dev/stripe", () => ({ createStripeClient: vi.fn() }));
vi.mock("../../../posthog.js", () => ({ track: vi.fn() }));

const pg = new PGlite({ extensions: { uuid_ossp } });
const db = drizzle(pg, { schema });
const client = db as unknown as dbClient;
const service = new WorkspaceService();
let userId: number;
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "../../packages/db/migrations" });
  const [user] = await db
    .insert(schema.users)
    .values({ email: "owner@example.com", emailVerified: true })
    .returning();
  assert(user);
  userId = user.id;
}, 30000);
afterAll(async () => {
  await pg.close();
});

it("creates the workspace, Production and admin membership and returns only public fields", async () => {
  const result = await service.createWorkspace(client, userId, {
    name: "  Acme  ",
  });
  const [workspace] = await db.select().from(schema.workspaces);
  const [environment] = await db.select().from(schema.environments);
  assert(workspace);
  assert(environment);
  expect(result).toEqual({
    workspace: { name: "Acme", publicId: workspace.publicId, slug: "acme" },
    environment: {
      name: "Production",
      publicId: environment.publicId,
      slug: "prod",
    },
  });
  expect(environment.workspaceId).toBe(workspace.id);
  expect(await db.select().from(schema.workspaceMembers)).toMatchObject([
    { userId, workspaceId: workspace.id, role: "admin" },
  ]);
  expect(track).toHaveBeenCalledWith("workspace_created", {
    via: "api",
    userId,
    workspaceId: workspace.id,
  });
});

it.each(["Another team", "a".repeat(255)])(
  "keeps a conflicting slug unique within the database limit",
  async (name) => {
    const first = await service.createWorkspace(client, userId, { name });
    const second = await service.createWorkspace(
      client,
      userId,
      { name },
      "mcp",
    );
    expect(second.workspace.slug).not.toBe(first.workspace.slug);
    expect(
      second.workspace.slug.endsWith("-" + second.workspace.publicId),
    ).toBe(true);
    expect(second.workspace.slug.length).toBeLessThanOrEqual(255);
    expect(track).toHaveBeenLastCalledWith(
      "workspace_created",
      expect.objectContaining({ via: "mcp" }),
    );
  },
);

it("uses the public ID for names with no slug characters", async () => {
  const { workspace } = await service.createWorkspace(client, userId, {
    name: "日本",
  });
  expect(workspace.slug).toBe(workspace.publicId);
});

it("rejects blank and oversized names", () => {
  for (const name of ["  ", "a".repeat(256)])
    expect(CreateWorkspaceSchema.safeParse({ name }).success).toBe(false);
});

it("rolls back both inserts when the membership write fails", async () => {
  const workspaces = await db.select().from(schema.workspaces);
  const environments = await db.select().from(schema.environments);
  vi.mocked(track).mockClear();
  await pg.exec(
    'ALTER TABLE "workspaceMembers" ADD CONSTRAINT fail_insert CHECK (false) NOT VALID',
  );
  try {
    await expect(
      service.createWorkspace(client, userId, { name: "Rollback" }),
    ).rejects.toThrow();
    expect(await db.select().from(schema.workspaces)).toEqual(workspaces);
    expect(await db.select().from(schema.environments)).toEqual(environments);
    expect(track).not.toHaveBeenCalled();
  } finally {
    await pg.exec('ALTER TABLE "workspaceMembers" DROP CONSTRAINT fail_insert');
  }
});

it("only allows active workspace admins to delete and cascades just that workspace", async () => {
  const { workspace, environment } = await service.createWorkspace(
    client,
    userId,
    { name: "Delete me" },
  );
  const [ws] = await db
    .select()
    .from(schema.workspaces)
    .where(eq(schema.workspaces.publicId, workspace.publicId));
  const [env] = await db
    .select()
    .from(schema.environments)
    .where(eq(schema.environments.publicId, environment.publicId));
  assert(ws);
  assert(env);
  const [member] = await db
    .insert(schema.users)
    .values({ email: "member@example.com", emailVerified: true })
    .returning();
  assert(member);
  await expect(
    service.deleteWorkspace(client, member.id, workspace.publicId),
  ).rejects.toMatchObject({ status: 404 });
  await db
    .insert(schema.workspaceMembers)
    .values({ workspaceId: ws.id, userId: member.id, role: "member" });
  expect(
    (await service.getWorkspacesByUserId(client, member.id))[0]?.canDelete,
  ).toBe(false);
  await expect(
    service.deleteWorkspace(client, member.id, workspace.publicId),
  ).rejects.toMatchObject({ status: 403 });
  await db
    .update(schema.workspaceMembers)
    .set({ role: "admin", deletedAt: new Date() })
    .where(eq(schema.workspaceMembers.userId, member.id));
  await expect(
    service.deleteWorkspace(client, member.id, workspace.publicId),
  ).rejects.toMatchObject({ status: 404 });
  const before = await service.getWorkspacesByUserId(client, userId);
  expect(before.find((x) => x.publicId === workspace.publicId)?.canDelete).toBe(
    true,
  );
  const environmentId = env.id;
  await db
    .insert(schema.subscribers)
    .values({ environmentId, email: "test@example.com" });
  await db
    .insert(schema.workflows)
    .values({ environmentId, name: "Test", key: "test" });
  await db.insert(schema.environmentKeys).values({
    environmentId,
    name: "Test",
    start: "sample",
    keyHash: "test",
    scopes: [],
  });
  await service.deleteWorkspace(client, userId, workspace.publicId);
  expect(await service.getWorkspacesByUserId(client, userId)).toEqual(
    before.filter((row) => row.publicId !== workspace.publicId),
  );
  expect(
    await db
      .select()
      .from(schema.workspaceMembers)
      .where(eq(schema.workspaceMembers.workspaceId, ws.id)),
  ).toHaveLength(0);
  expect(
    await service.listEnvironmentsForWorkspace(client, ws.id),
  ).toHaveLength(0);
  expect(
    await db
      .select()
      .from(schema.subscribers)
      .where(eq(schema.subscribers.environmentId, environmentId)),
  ).toHaveLength(0);
  expect(
    await db
      .select()
      .from(schema.workflows)
      .where(eq(schema.workflows.environmentId, environmentId)),
  ).toHaveLength(0);
  expect(
    await db
      .select()
      .from(schema.environmentKeys)
      .where(eq(schema.environmentKeys.environmentId, environmentId)),
  ).toHaveLength(0);
  expect(createStripeClient).not.toHaveBeenCalled();
  await expect(
    service.deleteWorkspace(client, userId, workspace.publicId),
  ).rejects.toMatchObject({ status: 404 });
});

it("keeps the workspace if billing fails and closes pending checkout and current subscriptions on retry", async () => {
  const { workspace } = await service.createWorkspace(client, userId, {
    name: "Paid",
  });
  const [ws] = await db
    .select()
    .from(schema.workspaces)
    .where(eq(schema.workspaces.publicId, workspace.publicId));
  assert(ws);
  await db
    .insert(schema.workspaceBilling)
    .values({ workspaceId: ws.id, stripeCustomerId: "cus_workspace" });
  const cancel = vi
    .fn()
    .mockRejectedValueOnce(new Error("unavailable"))
    .mockResolvedValue({});
  const expire = vi.fn().mockResolvedValue({});
  const sessions = vi
    .fn()
    .mockReturnValueOnce([{ id: "open", mode: "subscription" }])
    .mockReturnValue([]);
  const subscriptions = vi.fn().mockReturnValue([
    { id: "old", status: "canceled" },
    { id: "current", status: "active", metadata: { workspaceId: ws.publicId } },
  ]);
  vi.mocked(createStripeClient).mockReturnValue({
    customers: {
      retrieve: vi
        .fn()
        .mockResolvedValue({ metadata: { workspaceId: ws.publicId } }),
    },
    checkout: { sessions: { list: sessions, expire } },
    subscriptions: { list: subscriptions, cancel },
  } as unknown as Stripe);
  await expect(
    service.deleteWorkspace(client, userId, workspace.publicId),
  ).rejects.toMatchObject({ status: 503 });
  expect(
    await service.listEnvironmentsForWorkspace(client, ws.id),
  ).toHaveLength(1);
  expect(expire).toHaveBeenCalledWith("open");
  expect(subscriptions).toHaveBeenCalledWith({
    customer: "cus_workspace",
    status: "all",
  });
  await service.deleteWorkspace(client, userId, workspace.publicId);
  expect(cancel).toHaveBeenCalledTimes(2);
  expect(cancel).toHaveBeenCalledWith("current", {
    invoice_now: false,
    prorate: false,
  });
  expect(
    await service.listEnvironmentsForWorkspace(client, ws.id),
  ).toHaveLength(0);
});

it("checks customer and subscription ownership before cancelling a workspace plan", async () => {
  const { workspace } = await service.createWorkspace(client, userId, {
    name: "Mixed billing",
  });
  const [ws] = await db
    .select()
    .from(schema.workspaces)
    .where(eq(schema.workspaces.publicId, workspace.publicId));
  assert(ws);
  await db
    .insert(schema.workspaceBilling)
    .values({ workspaceId: ws.id, stripeCustomerId: "cus_mixed" });
  const cancel = vi.fn();
  const sessions = vi.fn().mockReturnValue([]);
  const retrieve = vi
    .fn()
    .mockResolvedValueOnce({ metadata: { workspaceId: "another" } })
    .mockResolvedValue({ metadata: { workspaceId: workspace.publicId } });
  vi.mocked(createStripeClient).mockReturnValue({
    customers: { retrieve },
    checkout: { sessions: { list: sessions } },
    subscriptions: {
      list: vi.fn().mockReturnValue([
        {
          id: "first",
          status: "active",
          metadata: { workspaceId: workspace.publicId },
        },
        {
          id: "second",
          status: "trialing",
          metadata: { workspaceId: "another" },
        },
      ]),
      cancel,
    },
  } as unknown as Stripe);
  await expect(
    service.deleteWorkspace(client, userId, workspace.publicId),
  ).rejects.toMatchObject({ status: 409 });
  expect(retrieve).toHaveBeenCalledWith("cus_mixed");
  expect(sessions).not.toHaveBeenCalled();
  await expect(
    service.deleteWorkspace(client, userId, workspace.publicId),
  ).rejects.toMatchObject({ status: 409 });
  expect(sessions).toHaveBeenCalledOnce();
  expect(cancel).not.toHaveBeenCalled();
  expect(
    await service.listEnvironmentsForWorkspace(client, ws.id),
  ).toHaveLength(1);
});
