import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { and, eq, isNull, sql } from "drizzle-orm";

import type { dbClient } from "@subscriber.dev/db/client";
import * as environmentRepo from "@subscriber.dev/db/repository/environment.repo";
import * as workspaceRepo from "@subscriber.dev/db/repository/workspace.repo";
import { workspaceMembers, workspaces } from "@subscriber.dev/db/schema";
import { createStripeClient } from "@subscriber.dev/stripe";

import { track } from "../../posthog.js";
import { requireAdmin } from "./requireAdmin.js";

@Injectable()
export class WorkspaceService {
  async createWorkspace(
    db: dbClient,
    userId: number,
    data: { name: string },
    via: "api" | "mcp" = "api",
  ) {
    const name = data.name.trim();
    if (!name) throw new BadRequestException("Enter a workspace name.");
    const { workspaceId, ...result } = await workspaceRepo.createWorkspace(
      db,
      userId,
      name,
    );
    track("workspace_created", { via, userId, workspaceId });
    return result;
  }

  async deleteWorkspace(db: dbClient, userId: number, publicId: string) {
    const result = await workspaceRepo.deleteAsAdmin(
      db,
      publicId,
      userId,
      async (customer) => {
        try {
          const stripe = createStripeClient();
          const account = await stripe.customers.retrieve(customer);
          if (account.deleted || account.metadata.workspaceId !== publicId)
            throw new ConflictException(
              "Couldn’t verify this workspace’s billing account. Contact support.",
            );

          // Close checkout before listing subscriptions. Webhooks may lag checkout.
          for await (const session of stripe.checkout.sessions.list({
            customer,
            status: "open",
          })) {
            if (session.mode === "subscription")
              await stripe.checkout.sessions.expire(session.id);
          }
          const subscriptions: string[] = [];
          for await (const sub of stripe.subscriptions.list({
            customer,
            status: "all",
          })) {
            if (
              sub.status === "canceled" ||
              sub.status === "incomplete_expired"
            )
              continue;
            if (sub.metadata.workspaceId !== publicId)
              throw new ConflictException(
                "Couldn’t verify this workspace’s subscription. Contact support.",
              );
            subscriptions.push(sub.id);
          }
          // Validate the complete list before cancelling anything.
          for (const id of subscriptions) {
            await stripe.subscriptions.cancel(id, {
              invoice_now: false,
              prorate: false,
            });
          }
        } catch (error) {
          if (error instanceof ConflictException) throw error;
          throw new ServiceUnavailableException(
            "Couldn’t close billing. The workspace was kept. Check billing before retrying.",
          );
        }
      },
    );
    if (result === "missing")
      throw new NotFoundException("Workspace not found");
    if (result === "forbidden")
      throw new ForbiddenException("Only admins can delete this workspace.");
    if (result === "busy")
      throw new ConflictException("Checkout in progress. Try again shortly.");
  }

  async getWorkspaceForUser(
    db: dbClient,
    userId: number,
    workspacePublicId: string,
  ) {
    const rows = await db
      .select({
        id: workspaces.id,
        publicId: workspaces.publicId,
        name: workspaces.name,
        slug: workspaces.slug,
      })
      .from(workspaces)
      .innerJoin(
        workspaceMembers,
        eq(workspaces.id, workspaceMembers.workspaceId),
      )
      .where(
        and(
          eq(workspaces.publicId, workspacePublicId),
          eq(workspaceMembers.userId, userId),
          isNull(workspaceMembers.deletedAt),
          isNull(workspaces.deletedAt),
        ),
      );

    return rows.at(0);
  }

  async createEnvironment(
    db: dbClient,
    workspaceId: number,
    userId: number,
    data: { name: string },
  ) {
    return this.saveEnvironment(db, workspaceId, userId, data.name);
  }

  async renameEnvironment(
    db: dbClient,
    workspaceId: number,
    userId: number,
    publicId: string,
    name: string,
  ) {
    return this.saveEnvironment(db, workspaceId, userId, name, publicId);
  }

  private async saveEnvironment(
    db: dbClient,
    workspaceId: number,
    userId: number,
    name: string,
    publicId?: string,
  ) {
    const trimmed = name.trim();
    if (!trimmed) throw new BadRequestException("Enter an environment name.");
    await requireAdmin(db, workspaceId, userId);
    const result = await environmentRepo.saveEnvironment(
      db,
      workspaceId,
      userId,
      trimmed,
      publicId,
    );
    if (result === "duplicate")
      throw new ConflictException(
        "An environment with this name already exists.",
      );
    if (result === "missing")
      throw new NotFoundException("Environment not found");
    if (!result)
      throw new InternalServerErrorException("Failed to create environment");
    return { publicId: result.publicId, name: result.name, slug: result.slug };
  }

  async listEnvironmentsForWorkspace(db: dbClient, workspaceId: number) {
    return environmentRepo.listForWorkspace(db, workspaceId);
  }

  async updateWorkspace(
    db: dbClient,
    workspaceId: number,
    userId: number,
    data: workspaceRepo.WorkspaceSettings,
  ) {
    await requireAdmin(db, workspaceId, userId);
    const workspace = await workspaceRepo.updateSettings(
      db,
      workspaceId,
      userId,
      data,
    );
    if (!workspace) throw new NotFoundException("Workspace not found");
    return workspace;
  }

  async getWorkspacesByUserId(db: dbClient, userId: number) {
    const result = await db
      .select({
        publicId: workspaces.publicId,
        name: workspaces.name,
        slug: workspaces.slug,
        postalAddress: workspaces.postalAddress,
        poweredBy: workspaces.poweredBy,
        canDelete: sql<boolean>`${workspaceMembers.role} = 'admin'`,
      })
      .from(workspaces)
      .innerJoin(
        workspaceMembers,
        eq(workspaces.id, workspaceMembers.workspaceId),
      )
      .where(
        and(
          eq(workspaceMembers.userId, userId),
          isNull(workspaceMembers.deletedAt),
          isNull(workspaces.deletedAt),
        ),
      );

    return result;
  }
}
