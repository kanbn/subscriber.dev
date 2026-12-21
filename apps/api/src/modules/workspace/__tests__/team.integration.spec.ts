import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { uuid_ossp } from "@electric-sql/pglite/contrib/uuid_ossp";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, expect, it } from "vitest";

import type { dbClient } from "@subscriber.dev/db/client";
import { getEnvironmentForUser } from "@subscriber.dev/db/repository/subscriber.repo";
import * as team from "@subscriber.dev/db/repository/team.repo";
import { createWorkspace } from "@subscriber.dev/db/repository/workspace.repo";
import * as schema from "@subscriber.dev/db/schema";

import type { BillingService } from "../../billing/billing.service.js";
import type { EnvironmentKeysService } from "../../environmentKeys/environmentKeys.service.js";
import { BillingTools } from "../../mcp/tools/billing.tools.js";
import { EnvironmentKeysTools } from "../../mcp/tools/environmentKeys.tools.js";
import { requireAdmin } from "../requireAdmin.js";
import { WorkspaceService } from "../workspace.service.js";

const pg = new PGlite({ extensions: { uuid_ossp } });
const db = drizzle(pg, { schema });
const client = db as unknown as dbClient;
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "../../packages/db/migrations" });
}, 30000);
afterAll(async () => {
  await pg.close();
});
async function setup(prefix: string, verified = true) {
  const [owner, member] = await db
    .insert(schema.users)
    .values([
      { email: prefix + "@example.com", emailVerified: true },
      { email: prefix + "Team@example.com", emailVerified: verified },
    ])
    .returning();
  assert(owner);
  assert(member);
  const { workspace, environment, workspaceId } = await createWorkspace(
    client,
    owner.id,
    prefix,
  );
  const id = workspace.publicId;
  const email = member.email.toLowerCase();
  const inviter = owner.id;
  async function invite() {
    const result = await team.invite(client, id, inviter, { email });
    assert(typeof result !== "string");
    return result.publicId;
  }
  const link = await invite();
  return {
    owner,
    member,
    id,
    email,
    environment,
    workspaceId,
    workspace,
    invite,
    link,
  };
}
it("requires a verified matching address and accepts a link once without disclosing internal IDs", async () => {
  const { owner, member, link, id, workspace } = await setup("verify", false);
  expect(await team.invitation(client, link, owner.id, false)).toBeUndefined();
  expect(await team.invitation(client, link, member.id, true)).toBeUndefined();
  expect(await team.list(client, id, member.id)).toBeUndefined();
  await db
    .update(schema.users)
    .set({ emailVerified: true })
    .where(eq(schema.users.id, member.id));
  const expected = { name: workspace.name, publicId: id };
  expect(await team.invitation(client, link, member.id, false)).toEqual(
    expected,
  );
  const results = await Promise.all(
    [1, 2].map(() => team.invitation(client, link, member.id, true)),
  );
  expect(results.filter(Boolean)).toEqual([expected]);
  const list = await team.list(client, id, member.id);
  expect(list?.members.find((m) => m.self)).toEqual({
    publicId: member.publicId,
    name: member.name,
    email: member.email,
    image: member.image,
    self: true,
    role: "member",
  });
});
it("scopes cancellation to a workspace, rejects duplicates and rotates expired or resent links", async () => {
  const { owner, member, link, id, email, invite } = await setup("rotate");
  const other = await createWorkspace(client, owner.id, "other");
  expect(
    await team.cancel(client, other.workspace.publicId, owner.id, link),
  ).toBe("missing");
  expect(await team.invite(client, id, owner.id, { email })).toBe("pending");
  expect(await team.invite(client, id, owner.id, { resend: link })).toBe(
    "recent",
  );
  await db
    .update(schema.workspaceInvitations)
    .set({ createdAt: new Date(Date.now() - 120000) })
    .where(eq(schema.workspaceInvitations.publicId, link));
  const fresh = await team.invite(client, id, owner.id, { resend: link });
  assert(typeof fresh !== "string");
  expect(await team.invitation(client, link, member.id, true)).toBeUndefined();
  await db
    .update(schema.workspaceInvitations)
    .set({ expiresAt: new Date(0) })
    .where(eq(schema.workspaceInvitations.publicId, fresh.publicId));
  expect(
    await team.invitation(client, fresh.publicId, member.id, true),
  ).toBeUndefined();
  const next = await invite();
  expect(await team.cancel(client, id, owner.id, next)).toBe("ok");
  expect(await team.invitation(client, next, member.id, true)).toBeUndefined();
});
it("blocks member escalation and revokes access and outstanding invites on removal", async () => {
  const { owner, member, link, id, email, invite, workspaceId, environment } =
    await setup("access");
  await team.invitation(client, link, member.id, true);
  const third = { email: "third@example.com" };
  expect(await team.invite(client, id, owner.id, { email })).toBe("member");
  const pending = await team.invite(client, id, owner.id, third);
  assert(typeof pending !== "string");
  expect((await team.list(client, id, member.id))?.invitations).toEqual([]);
  expect(await team.cancel(client, id, member.id, pending.publicId)).toBe(
    "forbidden",
  );
  expect(await team.invite(client, id, member.id, third)).toBe("forbidden");
  expect(
    await team.change(client, id, member.id, member.publicId, "admin"),
  ).toBe("forbidden");
  expect(
    await team.change(client, id, member.id, owner.publicId, "remove"),
  ).toBe("forbidden");
  await expect(
    requireAdmin(client, workspaceId, member.id),
  ).rejects.toMatchObject({ status: 403 });
  expect(
    await team.change(client, id, owner.id, member.publicId, "admin"),
  ).toBe("ok");
  await requireAdmin(client, workspaceId, member.id);
  await team.invite(client, id, member.id, { email: "fourth@example.com" });
  expect(
    await team.change(client, id, owner.id, member.publicId, "remove"),
  ).toBe("ok");
  expect(
    (await team.list(client, id, owner.id))?.invitations.map((i) => i.email),
  ).toEqual([third.email]);
  expect(
    await getEnvironmentForUser(client, member.id, environment.publicId),
  ).toBeUndefined();
  await team.invitation(client, await invite(), member.id, true);
  expect(
    await getEnvironmentForUser(client, member.id, environment.publicId),
  ).toBeDefined();
  expect(await team.isAdmin(client, workspaceId, member.id)).toBe(false);
  expect(
    await team.change(client, id, member.id, member.publicId, "remove"),
  ).toBe("ok");
});
it("keeps one admin through competing departures", async () => {
  const { owner, member, link, id } = await setup("last");
  expect(
    await team.change(client, id, owner.id, owner.publicId, "member"),
  ).toBe("last");
  await team.invitation(client, link, member.id, true);
  await team.change(client, id, owner.id, member.publicId, "admin");
  const changes = await Promise.all(
    [owner, member].map((person) =>
      team.change(client, id, person.id, person.publicId, "remove"),
    ),
  );
  expect(changes.sort()).toEqual(["last", "ok"]);
});

it("enforces admin checks on settings and MCP tools and tracks admin account deletion eligibility", async () => {
  const { member, link, id, environment, workspaceId } = await setup("tools");
  await team.invitation(client, link, member.id, true);
  const request = { user: member, db: client };
  const service = new WorkspaceService();
  const billing = new BillingTools({} as BillingService, service);
  const keys = new EnvironmentKeysTools({} as EnvironmentKeysService);
  await expect(
    billing.createBillingPortalLink({ workspaceId: id }, undefined, request),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    keys.listApiKeys(
      { environmentId: environment.publicId },
      undefined,
      request,
    ),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    service.createEnvironment(client, workspaceId, member.id, {
      name: "Private",
    }),
  ).rejects.toMatchObject({ status: 403 });
  expect(await team.administersWorkspace(client, member.id)).toBe(false);
  const personal = await createWorkspace(client, member.id, "Personal");
  expect(await team.administersWorkspace(client, member.id)).toBe(true);
  await db
    .delete(schema.workspaces)
    .where(eq(schema.workspaces.id, personal.workspaceId));
  expect(await team.administersWorkspace(client, member.id)).toBe(false);
});
