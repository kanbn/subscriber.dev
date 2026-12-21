import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from "@nestjs/common";
import { and, eq, isNull } from "drizzle-orm";

import type { dbClient } from "@subscriber.dev/db/client";
import * as environmentRepo from "@subscriber.dev/db/repository/environment.repo";
import * as workspaceRepo from "@subscriber.dev/db/repository/workspace.repo";
import {
  environments,
  workspaceMembers,
  workspaces,
} from "@subscriber.dev/db/schema";
import { generateSlug, generateUID } from "@subscriber.dev/shared/utils";

import { isUniqueViolation } from "../../common/isUniqueViolation.js";

@Injectable()
export class WorkspaceService {
  async createWorkspace(db: dbClient, userId: number, data: { name: string }) {
    // Slugs are globally unique, so a taken name (or one with no usable
    // characters) gets the workspace's publicId appended instead of failing.
    const publicId = generateUID();
    const baseSlug = generateSlug(data.name);
    const insertWorkspace = (slug: string) =>
      db
        .insert(workspaces)
        .values({
          publicId,
          name: data.name,
          slug,
          createdBy: userId,
          updatedBy: userId,
        })
        .returning();

    let workspace;
    try {
      [workspace] = await insertWorkspace(baseSlug || publicId);
    } catch (error) {
      if (!baseSlug || !isUniqueViolation(error)) throw error;
      [workspace] = await insertWorkspace(`${baseSlug}-${publicId}`);
    }

    // Create default environment
    const [environment] = await db
      .insert(environments)
      .values({
        workspaceId: workspace.id,
        name: "Production",
        slug: "prod",
        createdBy: userId,
        updatedBy: userId,
      })
      .returning();

    // Add user as admin member
    await db.insert(workspaceMembers).values({
      workspaceId: workspace.id,
      userId,
      role: "admin",
      createdBy: userId,
      updatedBy: userId,
    });

    return {
      workspaceId: workspace.id,
      workspace: {
        publicId: workspace.publicId,
        name: workspace.name,
        slug: workspace.slug,
      },
      environment: {
        publicId: environment.publicId,
        name: environment.name,
        slug: environment.slug,
      },
    };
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
