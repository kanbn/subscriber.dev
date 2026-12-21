import {
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Patch,
  Post,
  UseGuards,
} from "@nestjs/common";
import { ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import { createZodDto } from "nestjs-zod";
import { z } from "zod";

import { createDrizzleClient } from "@subscriber.dev/db/client";
import * as team from "@subscriber.dev/db/repository/team.repo";
import { sendEmail } from "@subscriber.dev/email";

import type { User } from "../../common/interfaces/user.interface.js";
import { CurrentUser } from "../../common/decorators/current-user.decorator.js";
import { AuthGuard } from "../../common/guards/auth.guard.js";

class TeamDto extends createZodDto(
  z.object({
    admin: z.boolean(),
    members: z.array(
      z.object({
        publicId: z.string(),
        name: z.string().nullable(),
        email: z.string(),
        image: z.string().nullable(),
        role: z.enum(["admin", "member", "guest"]),
        self: z.boolean(),
      }),
    ),
    invitations: z.array(
      z.object({
        publicId: z.string(),
        email: z.string(),
        expiresAt: z.string(),
      }),
    ),
  }),
) {}
class InviteDto extends createZodDto(
  z.object({ email: z.string().trim().toLowerCase().pipe(z.email().max(255)) }),
) {}
class InviteResultDto extends createZodDto(
  z.object({ publicId: z.string(), sent: z.boolean() }),
) {}
class MemberActionDto extends createZodDto(
  z.object({ action: z.enum(["admin", "member", "remove"]) }),
) {}
class InvitedWorkspaceDto extends createZodDto(
  z.object({ name: z.string(), publicId: z.string() }),
) {}

function check(result: string) {
  if (result === "missing")
    throw new NotFoundException("Workspace, member or invitation not found.");
  if (result === "forbidden")
    throw new ForbiddenException("Only admins can manage this team.");
  if (result === "last")
    throw new ConflictException("Make another member an admin first.");
  if (result === "member")
    throw new ConflictException("This person is already a member.");
  if (result === "pending")
    throw new ConflictException(
      "An invitation is already pending for this email.",
    );
  if (result === "recent")
    throw new ConflictException(
      "Wait a minute before sending another invitation.",
    );
}
const throttle = { ip: { limit: 15, ttl: 60000 } };
@Controller()
@ApiTags("Team")
@UseGuards(AuthGuard)
export class TeamController {
  @Get("workspaces/:workspaceId/members")
  @ApiOperation({ operationId: "getWorkspaceTeam" })
  @ApiResponse({ status: 200, type: TeamDto })
  async list(
    @CurrentUser() user: User,
    @Param("workspaceId") workspace: string,
  ): Promise<TeamDto> {
    const result = await team.list(createDrizzleClient(), workspace, user.id);
    if (!result) throw new NotFoundException("Workspace not found.");
    return result;
  }
  private async deliver(
    workspace: string,
    user: User,
    input: { email: string } | { resend: string },
  ): Promise<InviteResultDto> {
    const result = await team.invite(
      createDrizzleClient(),
      workspace,
      user.id,
      input,
    );
    if (typeof result === "string") {
      check(result);
      throw new ConflictException("Unable to create invitation.");
    }
    const base = process.env.NEXT_PUBLIC_BASE_URL?.replace(/\/$/, "");
    let sent = false;
    if (base && process.env.SMTP_HOST && process.env.EMAIL_FROM) {
      try {
        await sendEmail(
          result.email,
          "You’re invited to a workspace on subscriber.dev",
          "WORKSPACE_INVITE",
          {
            workspace: result.workspace,
            inviteUrl: base + "/invite/" + result.publicId,
          },
        );
        sent = true;
      } catch {
        // A pending invitation can still be copied or resent by an admin.
      }
    }
    return { publicId: result.publicId, sent };
  }
  @Post("workspaces/:workspaceId/invitations")
  @Throttle(throttle)
  @ApiOperation({ operationId: "inviteWorkspaceMember" })
  @ApiResponse({ status: 201, type: InviteResultDto })
  invite(
    @CurrentUser() user: User,
    @Param("workspaceId") workspace: string,
    @Body() input: InviteDto,
  ) {
    return this.deliver(workspace, user, { email: input.email });
  }
  @Post("workspaces/:workspaceId/invitations/:invitationId")
  @Throttle(throttle)
  @ApiOperation({ operationId: "resendWorkspaceInvitation" })
  @ApiResponse({ status: 201, type: InviteResultDto })
  resend(
    @CurrentUser() user: User,
    @Param("workspaceId") workspace: string,
    @Param("invitationId") id: string,
  ) {
    return this.deliver(workspace, user, { resend: id });
  }
  @Delete("workspaces/:workspaceId/invitations/:invitationId")
  @HttpCode(204)
  @ApiOperation({ operationId: "cancelWorkspaceInvitation" })
  @ApiResponse({ status: 204 })
  async cancel(
    @CurrentUser() user: User,
    @Param("workspaceId") workspace: string,
    @Param("invitationId") id: string,
  ) {
    check(await team.cancel(createDrizzleClient(), workspace, user.id, id));
  }
  @Patch("workspaces/:workspaceId/members/:person")
  @HttpCode(204)
  @ApiOperation({ operationId: "changeWorkspaceMember" })
  @ApiResponse({ status: 204 })
  async change(
    @CurrentUser() user: User,
    @Param("workspaceId") workspace: string,
    @Param("person") person: string,
    @Body() body: MemberActionDto,
  ) {
    check(
      await team.change(
        createDrizzleClient(),
        workspace,
        user.id,
        person,
        body.action,
      ),
    );
  }
  private async resolve(
    user: User,
    id: string,
    accept: boolean,
  ): Promise<InvitedWorkspaceDto> {
    const ws = await team.invitation(
      createDrizzleClient(),
      id,
      user.id,
      accept,
    );
    if (!ws)
      throw new NotFoundException(
        "Invitation unavailable. Check that you signed in with the invited email address.",
      );
    return ws;
  }
  @Get("workspace-invitations/:invitationId")
  @ApiOperation({ operationId: "getWorkspaceInvitation" })
  @ApiResponse({ status: 200, type: InvitedWorkspaceDto })
  details(@CurrentUser() user: User, @Param("invitationId") id: string) {
    return this.resolve(user, id, false);
  }
  @Post("workspace-invitations/:invitationId")
  @HttpCode(200)
  @ApiOperation({ operationId: "acceptWorkspaceInvitation" })
  @ApiResponse({ status: 200, type: InvitedWorkspaceDto })
  accept(@CurrentUser() user: User, @Param("invitationId") id: string) {
    return this.resolve(user, id, true);
  }
}
