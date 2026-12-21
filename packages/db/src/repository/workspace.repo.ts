import { and, eq, isNull } from "drizzle-orm";

import type { dbClient } from "@subscriber.dev/db/client";
import * as billingRepo from "@subscriber.dev/db/repository/billing.repo";
import * as managed from "@subscriber.dev/db/repository/managedSending.repo";
import {
  environments,
  workspaceMembers,
  workspaces,
} from "@subscriber.dev/db/schema";
import { generateSlug, generateUID } from "@subscriber.dev/shared/utils";

export function deleteAsAdmin(
  db: dbClient,
  publicId: string,
  userId: number,
  endBilling: (customerId: string) => Promise<void>,
) {
  return db.transaction(async (tx) => {
    const [workspace] = await tx
      .select({ id: workspaces.id, role: workspaceMembers.role })
      .from(workspaces)
      .innerJoin(
        workspaceMembers,
        eq(workspaceMembers.workspaceId, workspaces.id),
      )
      .where(
        and(
          eq(workspaces.publicId, publicId),
          eq(workspaceMembers.userId, userId),
          isNull(workspaces.deletedAt),
          isNull(workspaceMembers.deletedAt),
        ),
      )
      .for("update");
    if (!workspace) return "missing" as const;
    if (workspace.role !== "admin") return "forbidden" as const;
    if (!(await billingRepo.lockCheckout(tx, workspace.id)))
      return "busy" as const;

    const billing = await billingRepo.getBillingForWorkspace(tx, workspace.id);
    // Run the cascades first. A billing failure rolls back all local deletes.
    await managed.enqueueCleanup(
      tx,
      workspace.id,
      publicId,
      "workspace-deletion",
    );
    await tx.delete(workspaces).where(eq(workspaces.id, workspace.id));
    if (billing) await endBilling(billing.stripeCustomerId);
    return "deleted" as const;
  });
}

export function createWorkspace(db: dbClient, userId: number, name: string) {
  return db.transaction(async (tx) => {
    const publicId = generateUID();
    const base = generateSlug(name) || publicId;
    const audit = { createdBy: userId, updatedBy: userId };
    const fields = {
      id: workspaces.id,
      publicId: workspaces.publicId,
      name: workspaces.name,
      slug: workspaces.slug,
    };
    const insert = (slug: string) =>
      tx.insert(workspaces).values({ publicId, name, slug, ...audit });
    // A slug may already belong to another account. Keep the suffix inside varchar(255).
    const [initial] = await insert(base)
      .onConflictDoNothing({ target: workspaces.slug })
      .returning(fields);
    const workspace =
      initial ??
      (
        await insert(
          `${base.slice(0, 255 - publicId.length - 1)}-${publicId}`,
        ).returning(fields)
      ).at(0);
    if (!workspace) throw new Error("Workspace insert returned no row");
    const { id: workspaceId, ...details } = workspace;
    const [environment] = await tx
      .insert(environments)
      .values({
        workspaceId,
        name: "Production",
        slug: "prod",
        ...audit,
      })
      .returning({
        publicId: environments.publicId,
        name: environments.name,
        slug: environments.slug,
      });
    if (!environment) throw new Error("Environment insert returned no row");
    await tx
      .insert(workspaceMembers)
      .values({ workspaceId, userId, role: "admin", ...audit });
    return { workspaceId, workspace: details, environment };
  });
}

export const getFooterForEnvironment = async (
  db: dbClient,
  environmentId: number,
) => {
  const [row] = await db
    .select({
      postalAddress: workspaces.postalAddress,
      sender: workspaces.publicId,
    })
    .from(environments)
    .innerJoin(workspaces, eq(environments.workspaceId, workspaces.id))
    .where(eq(environments.id, environmentId));
  return row ?? { postalAddress: null, sender: null };
};

export const getPoweredByForEnvironment = async (
  db: dbClient,
  environmentId: number,
) => {
  const [row] = await db
    .select({ poweredBy: workspaces.poweredBy })
    .from(environments)
    .innerJoin(workspaces, eq(environments.workspaceId, workspaces.id))
    .where(eq(environments.id, environmentId));
  return row?.poweredBy ?? true;
};

export const getOwnerForEnvironment = async (
  db: dbClient,
  environmentId: number,
) => {
  const [row] = await db
    .select({ workspaceId: workspaces.id, userId: workspaces.createdBy })
    .from(environments)
    .innerJoin(workspaces, eq(environments.workspaceId, workspaces.id))
    .where(eq(environments.id, environmentId));
  return row;
};

export const getOwner = async (db: dbClient, workspaceId: number) => {
  const [row] = await db
    .select({ userId: workspaces.createdBy })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId));
  return row?.userId ?? null;
};

export interface WorkspaceSettings {
  name?: string;
  postalAddress?: string | null;
  poweredBy?: boolean;
}

export async function updateSettings(
  db: dbClient,
  workspaceId: number,
  userId: number,
  { name, postalAddress, poweredBy }: WorkspaceSettings,
) {
  const [workspace] = await db
    .update(workspaces)
    .set({
      name,
      postalAddress,
      poweredBy,
      updatedBy: userId,
      updatedAt: new Date(),
    })
    .where(and(eq(workspaces.id, workspaceId), isNull(workspaces.deletedAt)))
    .returning({
      publicId: workspaces.publicId,
      name: workspaces.name,
      slug: workspaces.slug,
      postalAddress: workspaces.postalAddress,
      poweredBy: workspaces.poweredBy,
    });
  return workspace ?? null;
}
