import type { OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Injectable,
  Logger,
  Post,
  Put,
  UseGuards,
} from "@nestjs/common";
import { ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import { seconds, Throttle } from "@nestjs/throttler";
import { createZodDto } from "nestjs-zod";
import { z } from "zod";

import type { EnvironmentForUser } from "@subscriber.dev/db/repository/subscriber.repo";
import { createDrizzleClient } from "@subscriber.dev/db/client";
import * as managed from "@subscriber.dev/db/repository/managedSending.repo";
import * as team from "@subscriber.dev/db/repository/team.repo";

import type { User } from "../../common/interfaces/user.interface.js";
import { CurrentEnvironment } from "../../common/decorators/current-environment.decorator.js";
import { CurrentUser } from "../../common/decorators/current-user.decorator.js";
import { AuthGuard } from "../../common/guards/auth.guard.js";
import { EnvironmentAccessGuard } from "../../common/guards/environment-access.guard.js";
import { senderName } from "./delivery.js";
import {
  hasManagedCredentials,
  InvalidDomain,
  managedClient,
  removeResources,
  unavailable,
  verifyDomain,
} from "./managedSes.js";

class ManagedSenderDto extends createZodDto(
  z.strictObject({
    fromEmail: z.email().max(254),
    fromName: senderName.nullable(),
    replyTo: z.email().max(254).nullable(),
  }),
) {}
class ManagedStatusDto extends createZodDto(
  z.object({
    status: z.enum([
      "unapproved",
      "approved",
      "pending",
      "active",
      "suspended",
    ]),
    canManage: z.boolean().optional(),
    domain: z.string().optional(),
    fromEmail: z.string().nullish(),
    fromName: z.string().nullish(),
    replyTo: z.string().nullish(),
    checkedAt: z.string().nullish(),
    checkFailed: z.boolean().optional(),
    reserved: z.number().optional(),
    dmarc: z.string().nullish(),
    monthlyLimit: z.number().optional(),
    used: z.number().optional(),
    records: z
      .array(
        z.object({
          name: z.string(),
          type: z.enum(["CNAME", "MX", "TXT"]),
          value: z.string(),
          verified: z.boolean(),
        }),
      )
      .optional(),
  }),
) {}
async function admin(env: EnvironmentForUser, user: User) {
  const db = createDrizzleClient();
  if (!(await team.isAdmin(db, env.workspaceId, user.id)))
    throw new ForbiddenException(
      "Only a workspace admin can configure managed sending.",
    );
  return db;
}
async function check(env: number) {
  const db = createDrizzleClient();
  const row = await managed.get(db, env);
  if (!row || row.plan.paused || !row.domain.fromEmail)
    throw new ForbiddenException(
      "Managed sending requires support approval and a sender.",
    );
  const r = row.domain;
  try {
    const result = await verifyDomain(
      managedClient(),
      r.publicId,
      r.domain,
      !r.records,
      !r.verifiedAt,
    );
    if (
      !(await managed.checked(
        db,
        env,
        r.publicId,
        result.records,
        result.dmarc,
        result.verified,
      ))
    )
      throw unavailable();
  } catch (error) {
    if (error instanceof InvalidDomain && r.records)
      await managed.checked(
        db,
        env,
        r.publicId,
        r.records,
        r.dmarc ?? "check_parent",
        false,
      );
    else await managed.checkFailed(db, r.publicId);
    throw unavailable();
  }
  return managed.status(db, env);
}
@Injectable()
export class ManagedVerifier implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running = false;
  onModuleInit() {
    if (!hasManagedCredentials()) return;
    this.timer = setInterval(() => void this.poll(), 60000);
    this.timer.unref();
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }
  private async poll() {
    if (this.running) return;
    this.running = true;
    try {
      const db = createDrizzleClient();
      const job = await managed.claimCleanup(db);
      if (job) {
        try {
          await removeResources(managedClient(), job);
          await managed.finishCleanup(db, job, true);
        } catch {
          Logger.warn(
            "Managed cleanup failed for " + job.publicId,
            ManagedVerifier.name,
          );
          await managed.finishCleanup(db, job, false);
        }
      }
      await managed.pruneHolds(db);
      for (const r of await managed.due(createDrizzleClient())) {
        try {
          await check(r.environmentId);
        } catch {
          Logger.warn(
            "Could not verify a managed domain",
            ManagedVerifier.name,
          );
        }
      }
    } catch {
      Logger.warn("Could not load managed domains", ManagedVerifier.name);
    } finally {
      this.running = false;
    }
  }
}
@ApiTags("Managed sending")
@Controller("managed-sending")
@UseGuards(AuthGuard, EnvironmentAccessGuard)
export class ManagedController {
  @Get()
  @ApiOperation({ operationId: "getManagedSending" })
  @ApiResponse({ status: 200, type: ManagedStatusDto })
  async status(
    @CurrentEnvironment() env: EnvironmentForUser,
    @CurrentUser() user: User,
  ) {
    const db = createDrizzleClient();
    const state = await managed.status(db, env.id);
    if (state.status === "unapproved") return state;
    return {
      ...state,
      canManage: await team.isAdmin(db, env.workspaceId, user.id),
    };
  }
  @Put()
  @Throttle({ ip: { limit: 10, ttl: seconds(60) } })
  @ApiOperation({ operationId: "saveManagedSender" })
  @ApiResponse({ status: 200, type: ManagedStatusDto })
  async save(
    @CurrentEnvironment() env: EnvironmentForUser,
    @CurrentUser() user: User,
    @Body() body: ManagedSenderDto,
  ) {
    const db = await admin(env, user);
    const row = await managed.get(db, env.id);
    if (!row || row.plan.paused)
      throw new ForbiddenException(
        "Contact support to enable managed sending.",
      );
    if (body.fromEmail.split("@")[1] !== row.domain.domain)
      throw new BadRequestException("Use an address on your approved domain.");
    managedClient();
    if (!(await managed.sender(db, env.id, user.id, body)))
      throw new ConflictException(
        "Disconnect other email providers before configuring managed sending, or contact support.",
      );
    if (!row.domain.records) return check(env.id);
    return managed.status(db, env.id);
  }
  @Post("verify")
  @HttpCode(200)
  @Throttle({ ip: { limit: 10, ttl: seconds(60) } })
  @ApiOperation({ operationId: "verifyManagedSender" })
  @ApiResponse({ status: 200, type: ManagedStatusDto })
  async verify(
    @CurrentEnvironment() env: EnvironmentForUser,
    @CurrentUser() user: User,
  ) {
    await admin(env, user);
    return check(env.id);
  }
}
