import { and, asc, eq, gt, isNull, sql } from "drizzle-orm";

import type { dbClient } from "@subscriber.dev/db/client";
import {
  workspaceInvitations as invites,
  workspaceMembers as members,
  users,
  workspaces,
} from "@subscriber.dev/db/schema";
import { generateUID } from "@subscriber.dev/shared/utils";

type Tx = Parameters<Parameters<dbClient["transaction"]>[0]>[0];
const active = (
  workspaceId: number,
  userId: number | typeof invites.createdBy,
) =>
  and(
    eq(members.workspaceId, workspaceId),
    eq(members.userId, userId),
    isNull(members.deletedAt),
  );

export async function isAdmin(
  db: dbClient,
  workspaceId: number,
  userId: number,
) {
  const [admin] = await db
    .select({ id: members.id })
    .from(members)
    .where(and(active(workspaceId, userId), eq(members.role, "admin")));
  return !!admin;
}

// Account deletion cascades membership rows outside the team write path.
export async function administersWorkspace(db: dbClient, userId: number) {
  const [row] = await db
    .select({ id: members.id })
    .from(members)
    .innerJoin(workspaces, eq(workspaces.id, members.workspaceId))
    .where(
      and(
        eq(members.userId, userId),
        eq(members.role, "admin"),
        isNull(members.deletedAt),
        isNull(workspaces.deletedAt),
      ),
    )
    .limit(1);
  return !!row;
}

// All membership changes take the workspace lock first, then recheck permissions.
// Concurrent removals and demotions cannot both see another remaining admin.
async function access(
  tx: Tx,
  workspace: string,
  userId: number,
  write: boolean,
) {
  const query = tx
    .select({ id: workspaces.id, name: workspaces.name })
    .from(workspaces)
    .where(
      and(eq(workspaces.publicId, workspace), isNull(workspaces.deletedAt)),
    );
  const [ws] = await (write ? query.for("update") : query.for("share"));
  if (!ws) return;
  const [self] = await tx
    .select({ role: members.role })
    .from(members)
    .where(active(ws.id, userId));
  return self ? { ...ws, admin: self.role === "admin" } : undefined;
}

export function list(db: dbClient, workspace: string, userId: number) {
  return db.transaction(async (tx) => {
    const ws = await access(tx, workspace, userId, false);
    if (!ws) return;
    const people = await tx
      .select({
        publicId: users.publicId,
        name: users.name,
        email: users.email,
        image: users.image,
        role: members.role,
        self: sql<boolean>`${members.userId} = ${userId}`,
      })
      .from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .where(and(eq(members.workspaceId, ws.id), isNull(members.deletedAt)))
      .orderBy(asc(members.createdAt), asc(members.id));
    const pending = ws.admin
      ? await tx
          .select({
            publicId: invites.publicId,
            email: invites.email,
            expiresAt: invites.expiresAt,
          })
          .from(invites)
          .where(
            and(
              eq(invites.workspaceId, ws.id),
              gt(invites.expiresAt, new Date()),
            ),
          )
          .orderBy(invites.createdAt)
      : [];
    return {
      admin: ws.admin,
      members: people,
      invitations: pending.map((row) => ({
        ...row,
        expiresAt: row.expiresAt.toISOString(),
      })),
    };
  });
}

export function invite(
  db: dbClient,
  workspace: string,
  userId: number,
  input: { email: string } | { resend: string },
) {
  return db.transaction(async (tx) => {
    const ws = await access(tx, workspace, userId, true);
    if (!ws) return "missing" as const;
    if (!ws.admin) return "forbidden" as const;
    const [pending] = await tx
      .select()
      .from(invites)
      .where(
        and(
          eq(invites.workspaceId, ws.id),
          "email" in input
            ? eq(invites.email, input.email)
            : eq(invites.publicId, input.resend),
        ),
      );
    const email = "email" in input ? input.email : pending?.email;
    if (!email) return "missing" as const;
    const [existing] = await tx
      .select({ id: users.id })
      .from(users)
      .innerJoin(members, eq(users.id, members.userId))
      .where(
        and(
          eq(members.workspaceId, ws.id),
          isNull(members.deletedAt),
          sql`lower(${users.email})=${email}`,
        ),
      );
    if (existing) return "member" as const;
    const now = new Date();
    if (pending && pending.expiresAt > now) {
      if ("email" in input) return "pending" as const;
      if (now.getTime() - pending.createdAt.getTime() < 60000)
        return "recent" as const;
    }
    const details = {
      workspaceId: ws.id,
      publicId: generateUID(),
      email,
      createdBy: userId,
      createdAt: now,
      expiresAt: new Date(now.getTime() + 7 * 86400000),
    };
    await tx
      .insert(invites)
      .values(details)
      .onConflictDoUpdate({
        target: [invites.workspaceId, invites.email],
        set: details,
      });
    return { email, workspace: ws.name, publicId: details.publicId };
  });
}

export function cancel(
  db: dbClient,
  workspace: string,
  userId: number,
  id: string,
) {
  return db.transaction(async (tx) => {
    const ws = await access(tx, workspace, userId, true);
    if (!ws) return "missing" as const;
    if (!ws.admin) return "forbidden" as const;
    const [item] = await tx
      .delete(invites)
      .where(and(eq(invites.workspaceId, ws.id), eq(invites.publicId, id)))
      .returning({ id: invites.id });
    return item ? ("ok" as const) : ("missing" as const);
  });
}

export function invitation(
  db: dbClient,
  publicId: string,
  userId: number,
  accept: boolean,
) {
  return db.transaction(async (tx) => {
    const [info] = await tx
      .select({ id: invites.workspaceId })
      .from(invites)
      .where(eq(invites.publicId, publicId));
    if (!info) return;
    const wsQuery = tx
      .select({ publicId: workspaces.publicId, name: workspaces.name })
      .from(workspaces)
      .where(and(eq(workspaces.id, info.id), isNull(workspaces.deletedAt)));
    const [ws] = await (accept ? wsQuery.for("update") : wsQuery);
    if (!ws) return;
    const [row] = await tx
      .select({ id: invites.id })
      .from(invites)
      .innerJoin(
        users,
        and(
          eq(users.id, userId),
          eq(users.emailVerified, true),
          sql`lower(${users.email})=${invites.email}`,
        ),
      )
      .innerJoin(
        members,
        and(active(info.id, invites.createdBy), eq(members.role, "admin")),
      )
      .where(
        and(
          eq(invites.workspaceId, info.id),
          eq(invites.publicId, publicId),
          gt(invites.expiresAt, new Date()),
        ),
      );
    if (!row) return;
    if (accept) {
      const [current] = await tx
        .select({ id: members.id })
        .from(members)
        .where(active(info.id, userId));
      if (!current) {
        const values = {
          workspaceId: info.id,
          userId,
          role: "member" as const,
          createdAt: new Date(),
          updatedAt: new Date(),
          createdBy: userId,
          updatedBy: userId,
          deletedAt: null,
          deletedBy: null,
        };
        await tx
          .insert(members)
          .values(values)
          .onConflictDoUpdate({
            target: [members.workspaceId, members.userId],
            set: values,
          });
      }
      await tx.delete(invites).where(eq(invites.id, row.id));
    }
    return ws;
  });
}

export function change(
  db: dbClient,
  workspace: string,
  userId: number,
  person: string,
  action: "admin" | "member" | "remove",
) {
  return db.transaction(async (tx) => {
    const ws = await access(tx, workspace, userId, true);
    if (!ws) return "missing" as const;
    const [target] = await tx
      .select({ id: members.id, userId: members.userId, role: members.role })
      .from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .where(
        and(
          eq(members.workspaceId, ws.id),
          isNull(members.deletedAt),
          eq(users.publicId, person),
        ),
      );
    if (!target) return "missing" as const;
    if (!ws.admin && !(action === "remove" && target.userId === Number(userId)))
      return "forbidden" as const;
    if (target.role === "admin" && action !== "admin") {
      const admins = await tx
        .select({ id: members.id })
        .from(members)
        .where(
          and(
            eq(members.workspaceId, ws.id),
            eq(members.role, "admin"),
            isNull(members.deletedAt),
          ),
        )
        .limit(2);
      if (admins.length < 2) return "last" as const;
      await tx
        .delete(invites)
        .where(
          and(
            eq(invites.workspaceId, ws.id),
            eq(invites.createdBy, target.userId),
          ),
        );
    }
    await tx
      .update(members)
      .set({
        updatedBy: userId,
        updatedAt: new Date(),
        ...(action === "remove"
          ? { deletedBy: userId, deletedAt: new Date() }
          : { role: action }),
      })
      .where(eq(members.id, target.id));
    return "ok" as const;
  });
}
