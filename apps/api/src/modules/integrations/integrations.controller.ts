import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  UseGuards,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";

import type { EnvironmentForUser } from "@subscriber.dev/db/repository/subscriber.repo";
import { createDrizzleClient } from "@subscriber.dev/db/client";

import type { User } from "../../common/interfaces/user.interface.js";
import { CurrentEnvironment } from "../../common/decorators/current-environment.decorator.js";
import { CurrentUser } from "../../common/decorators/current-user.decorator.js";
import { RequiresScope } from "../../common/environmentKey.js";
import { AuthGuard } from "../../common/guards/auth.guard.js";
import { EnvironmentAccessGuard } from "../../common/guards/environment-access.guard.js";
import { track } from "../../posthog.js";
import {
  IntegrationResponseDto,
  ListIntegrationsResponseDto,
  UpsertIntegrationDto,
} from "./dto/integration.dto.js";
import { IntegrationsService } from "./integrations.service.js";

@ApiTags("Integrations")
@ApiBearerAuth("bearer")
@Controller("integrations")
@UseGuards(AuthGuard, EnvironmentAccessGuard)
export class IntegrationsController {
  constructor(private readonly integrationsService: IntegrationsService) {}

  @Patch(":type")
  @ApiHeader({
    name: "x-integration-version",
    required: false,
    description:
      "Pass the original updatedAt to prevent overwrites, or new to connect only if absent.",
  })
  @ApiResponse({
    status: 409,
    description: "The integration changed since it was opened.",
  })
  @RequiresScope("integrations:write")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: "upsertIntegration",
    summary: "Configure an integration",
    description:
      'Creates or updates the integration of the given type for this environment (e.g. "smtp"). Body shape depends on the integration type; secret fields (e.g. password) are encrypted at rest and never returned. Changing the SMTP host requires both username and password. For other updates, omit secret fields to keep the stored ones; config fields are always replaced in full.',
  })
  @ApiParam({ name: "type", type: "string" })
  @ApiResponse({
    status: 200,
    description: "Integration saved",
    type: IntegrationResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: "Invalid config or failed verification",
  })
  @ApiResponse({
    status: 404,
    description: "Environment or integration type not found",
  })
  async upsert(
    @CurrentUser() user: User | null,
    @CurrentEnvironment() environment: EnvironmentForUser,
    @Param("type") type: string,
    @Body() body: UpsertIntegrationDto,
    @Headers("x-integration-version") version?: string,
  ): Promise<IntegrationResponseDto> {
    const db = createDrizzleClient();

    const integration = await this.integrationsService.upsert(
      db,
      environment.id,
      type,
      body,
      user?.id ?? null,
      version,
    );
    track(
      "integration_configured",
      { via: "api", userId: user?.id, workspaceId: environment.workspaceId },
      { integration_type: type },
    );
    return integration;
  }

  @Patch(":type/primary")
  @ApiHeader({
    name: "x-integration-version",
    required: false,
    description: "Pass the original updatedAt to promote only that version.",
  })
  @ApiResponse({
    status: 409,
    description: "The integration changed since it was opened.",
  })
  @RequiresScope("integrations:write")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: "setPrimaryIntegration",
    summary: "Set an integration as primary",
    description:
      "Moves this integration to the front of the environment's failover order (tried first on send). The rest keep their relative order as fallbacks.",
  })
  @ApiParam({ name: "type", type: "string" })
  @ApiResponse({
    status: 200,
    description: "Integration promoted to primary",
    type: IntegrationResponseDto,
  })
  @ApiResponse({
    status: 404,
    description: "Environment or integration not found",
  })
  async setPrimary(
    @CurrentEnvironment() environment: EnvironmentForUser,
    @Param("type") type: string,
    @Headers("x-integration-version") version?: string,
  ): Promise<IntegrationResponseDto> {
    const db = createDrizzleClient();

    return this.integrationsService.setPrimary(
      db,
      environment.id,
      type,
      version,
    );
  }

  @Get()
  @RequiresScope("integrations:read")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: "listIntegrations",
    summary: "List configured integrations",
    description:
      "Returns every integration configured for this environment, sanitized (no secrets).",
  })
  @ApiResponse({ status: 200, type: ListIntegrationsResponseDto })
  @ApiResponse({ status: 404, description: "Environment not found" })
  async list(
    @CurrentEnvironment() environment: EnvironmentForUser,
  ): Promise<ListIntegrationsResponseDto> {
    const db = createDrizzleClient();

    return this.integrationsService.list(db, environment.id);
  }

  @Get(":type")
  @RequiresScope("integrations:read")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: "getIntegration",
    summary: "Get an integration",
    description:
      "Returns the sanitized config for a single integration type (no secrets).",
  })
  @ApiParam({ name: "type", type: "string" })
  @ApiResponse({ status: 200, type: IntegrationResponseDto })
  @ApiResponse({
    status: 404,
    description: "Environment or integration not found",
  })
  async get(
    @CurrentEnvironment() environment: EnvironmentForUser,
    @Param("type") type: string,
  ): Promise<IntegrationResponseDto> {
    const db = createDrizzleClient();

    return this.integrationsService.get(db, environment.id, type);
  }

  @Delete(":type")
  @ApiHeader({
    name: "x-integration-version",
    required: false,
    description: "Pass the original updatedAt to disconnect only that version.",
  })
  @ApiResponse({
    status: 409,
    description: "The integration changed since it was opened.",
  })
  @RequiresScope("integrations:write")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: "deleteIntegration",
    summary: "Remove an integration",
  })
  @ApiParam({ name: "type", type: "string" })
  @ApiResponse({ status: 204, description: "Integration deleted" })
  @ApiResponse({
    status: 404,
    description: "Environment or integration not found",
  })
  async delete(
    @CurrentEnvironment() environment: EnvironmentForUser,
    @Param("type") type: string,
    @Headers("x-integration-version") version?: string,
  ): Promise<void> {
    const db = createDrizzleClient();

    await this.integrationsService.delete(db, environment.id, type, version);
  }
}
