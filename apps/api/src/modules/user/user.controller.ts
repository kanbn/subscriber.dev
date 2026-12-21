import type { Request } from "express";
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";

import { createDrizzleClient } from "@subscriber.dev/db/client";

import type { User } from "../../common/interfaces/user.interface.js";
import { CurrentUser } from "../../common/decorators/current-user.decorator.js";
import { AuthGuard } from "../../common/guards/auth.guard.js";
import { getAuth, headersFromRaw } from "../../common/guards/session.util.js";
import { MAX_IMAGE_BYTES } from "../uploads/storage.js";
import {
  AgentResponseDto,
  AvatarFieldsDto,
  UpdateUserDto,
  UpdateUserResponseDto,
  UserResponseDto,
} from "./dto/user.dto.js";
import { UserService } from "./user.service.js";

@ApiTags("Users")
@ApiBearerAuth("bearer")
@Controller("users")
@UseGuards(AuthGuard)
export class UserController {
  constructor(private readonly userService: UserService) {}

  @Get("me")
  @ApiOperation({ operationId: "getCurrentUser", summary: "Get current user" })
  @ApiResponse({ status: 200, type: UserResponseDto })
  async getUser(@CurrentUser() user: User): Promise<UserResponseDto> {
    const db = createDrizzleClient();
    return this.userService.getUser(db, user.id);
  }

  @Put()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: "updateCurrentUser",
    summary: "Update current user",
  })
  @ApiResponse({ status: 200, type: UpdateUserResponseDto })
  @ApiResponse({ status: 400, description: "Invalid profile changes" })
  async updateUser(
    @CurrentUser() user: User,
    @Body() input: UpdateUserDto,
  ): Promise<UpdateUserResponseDto> {
    const db = createDrizzleClient();
    return this.userService.updateUser(db, user.publicId, input);
  }

  @Post("me/avatar")
  @UseInterceptors(
    FileInterceptor("file", {
      limits: {
        fileSize: MAX_IMAGE_BYTES,
        files: 1,
        fields: 1,
        fieldSize: 1024,
      },
    }),
  )
  @ApiConsumes("multipart/form-data")
  @ApiBody({
    schema: {
      type: "object",
      properties: {
        name: { type: "string", minLength: 1, maxLength: 255 },
        file: { type: "string", format: "binary" },
      },
      required: ["file"],
    },
  })
  @ApiOperation({
    operationId: "uploadAvatar",
    summary: "Upload a profile picture for the current account",
  })
  @ApiResponse({ status: 201, type: UpdateUserResponseDto })
  @ApiResponse({ status: 400, description: "Invalid profile picture" })
  @ApiResponse({ status: 413, description: "Picture exceeds the upload limit" })
  @ApiResponse({
    status: 503,
    description: "Profile picture storage unavailable",
  })
  async uploadAvatar(
    @CurrentUser() user: User,
    @Body() fields: AvatarFieldsDto,
    @UploadedFile() file: { buffer: Buffer } | undefined,
  ): Promise<UpdateUserResponseDto> {
    if (!file) throw new BadRequestException("Choose a profile picture.");
    return this.userService.uploadAvatar(
      createDrizzleClient(),
      user.publicId,
      file.buffer,
      fields.name,
    );
  }

  @Get("me/agents")
  @ApiOperation({
    operationId: "listAgents",
    summary: "List AI agents connected through MCP sign-in",
  })
  @ApiResponse({ status: 200, type: [AgentResponseDto] })
  async listAgents(@CurrentUser() user: User): Promise<AgentResponseDto[]> {
    const db = createDrizzleClient();
    return this.userService.listAgents(db, user.id);
  }

  @Delete("me/agents/:clientId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: "disconnectAgent",
    summary: "Disconnect an AI agent and revoke its access",
  })
  @ApiResponse({ status: 204 })
  @ApiResponse({ status: 404, description: "Agent not found" })
  async disconnectAgent(
    @CurrentUser() user: User,
    @Param("clientId") clientId: string,
  ): Promise<void> {
    const db = createDrizzleClient();
    await this.userService.disconnectAgent(db, user.id, clientId);
  }

  @Delete("me/session")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: "signOut",
    summary: "Sign out the session this request was made with",
  })
  @ApiResponse({ status: 204 })
  @ApiResponse({ status: 401, description: "Not signed in" })
  async signOut(@Req() req: Request): Promise<void> {
    const { auth } = getAuth();
    await auth.api.signOut({ headers: headersFromRaw(req.headers) });
  }
}
