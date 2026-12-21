import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";

import type { EnvironmentForUser } from "@subscriber.dev/db/repository/subscriber.repo";
import { createDrizzleClient } from "@subscriber.dev/db/client";
import * as subscriberRepo from "@subscriber.dev/db/repository/subscriber.repo";

import type { User } from "../../common/interfaces/user.interface.js";
import { CurrentEnvironment } from "../../common/decorators/current-environment.decorator.js";
import { CurrentUser } from "../../common/decorators/current-user.decorator.js";
import { RequiresScope } from "../../common/environmentKey.js";
import { AuthGuard } from "../../common/guards/auth.guard.js";
import { EnvironmentAccessGuard } from "../../common/guards/environment-access.guard.js";
import {
  BulkUpsertSubscribersDto,
  BulkUpsertSubscribersResponseDto,
} from "./dto/bulk-upsert-subscribers.dto.js";
import {
  CreateSubscriberDto,
  CreateSubscriberResponseDto,
} from "./dto/create-subscriber.dto.js";
import { GetSubscriberResponseDto } from "./dto/get-subscriber.dto.js";
import {
  ListSubscribersQueryDto,
  ListSubscribersResponseDto,
} from "./dto/list-subscribers.dto.js";
import {
  GetSubscriberEmailQueryDto,
  GetSubscriberEmailResponseDto,
  ListSubscriberActivityQueryDto,
  ListSubscriberActivityResponseDto,
} from "./dto/subscriber-activity.dto.js";
import {
  AddTagDto,
  ChangeTagsDto,
  ListTagsResponseDto,
  TagResponseDto,
} from "./dto/tag.dto.js";
import {
  UpdatePreferencesDto,
  UpdatePreferencesResponseDto,
} from "./dto/update-preferences.dto.js";
import {
  UpdateSubscriberDto,
  UpdateSubscriberResponseDto,
} from "./dto/update-subscriber.dto.js";
import { SubscriberService } from "./subscriber.service.js";

@ApiTags("Subscribers")
@ApiBearerAuth("bearer")
@Controller("subscribers")
@UseGuards(AuthGuard, EnvironmentAccessGuard)
export class SubscriberController {
  constructor(private readonly subscriberService: SubscriberService) {}

  @Get()
  @RequiresScope("subscribers:read")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: "listSubscribers",
    summary: "List subscribers",
    description:
      "Returns a paginated list of active subscribers in the environment",
  })
  @ApiQuery({ name: "limit", required: false, type: Number })
  @ApiQuery({ name: "offset", required: false, type: Number })
  @ApiQuery({
    name: "publicId",
    required: false,
    type: String,
    description: "Filter to the subscriber with this exact public ID",
  })
  @ApiQuery({
    name: "email",
    required: false,
    type: String,
    description: "Filter to the subscriber with this exact email address",
  })
  @ApiQuery({
    name: "externalId",
    required: false,
    type: String,
    description: "Filter to the subscriber with this exact external ID",
  })
  @ApiQuery({ name: "listId", required: false, type: String })
  @ApiQuery({
    name: "listStatus",
    required: false,
    enum: ["subscribed", "unsubscribed"],
  })
  @ApiQuery({
    name: "emailOptedIn",
    required: false,
    type: Boolean,
    description:
      "Filter by the subscriber's latest email preference (true = opted in, false = opted out)",
  })
  @ApiQuery({
    name: "q",
    required: false,
    type: String,
    description:
      "Case-insensitive partial match across email, phone, externalId, firstName, lastName, and name",
  })
  @ApiResponse({ status: 200, type: ListSubscribersResponseDto })
  @ApiResponse({ status: 404, description: "Environment not found" })
  async listSubscribers(
    @CurrentEnvironment() environment: EnvironmentForUser,
    @Query() query: ListSubscribersQueryDto,
  ): Promise<ListSubscribersResponseDto> {
    const db = createDrizzleClient();

    return this.subscriberService.listSubscribers(db, environment.id, {
      limit: query.limit,
      offset: query.offset,
      publicId: query.publicId,
      email: query.email,
      externalId: query.externalId,
      listId: query.listId,
      listStatus: query.listStatus,
      emailOptedIn: query.emailOptedIn,
      q: query.q,
    });
  }

  @Get("tags")
  @RequiresScope("subscribers:read")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: "listTags",
    summary: "List distinct tags",
    description:
      "Returns every distinct tag currently in use across subscribers in the environment",
  })
  @ApiResponse({ status: 200, type: ListTagsResponseDto })
  @ApiResponse({ status: 404, description: "Environment not found" })
  async listTags(
    @CurrentEnvironment() environment: EnvironmentForUser,
  ): Promise<ListTagsResponseDto> {
    const db = createDrizzleClient();

    return this.subscriberService.listTags(db, environment.id);
  }

  @Get(":subscriberId/activity")
  @Header("Cache-Control", "private, no-store")
  @RequiresScope("subscribers:activity")
  @ApiOperation({
    operationId: "listSubscriberActivity",
    summary: "List subscriber activity",
    description:
      "Email sends and bounces, workflow runs, preference changes and tag changes, newest first. Sent means the provider accepted the email.",
  })
  @ApiParam({ name: "subscriberId", type: "string" })
  @ApiResponse({ status: 200, type: ListSubscriberActivityResponseDto })
  @ApiResponse({ status: 404, description: "Subscriber not found" })
  async listSubscriberActivity(
    @CurrentEnvironment() environment: EnvironmentForUser,
    @Param("subscriberId") subscriberId: string,
    @Query() query: ListSubscriberActivityQueryDto,
  ): Promise<ListSubscriberActivityResponseDto> {
    return this.subscriberService.listSubscriberActivity(
      createDrizzleClient(),
      environment.id,
      subscriberId,
      query,
    );
  }

  @Get(":subscriberId/emails/:emailId")
  @Header("Cache-Control", "private, no-store")
  @RequiresScope("emails:read")
  @ApiOperation({
    operationId: "getSubscriberEmail",
    summary: "Get the rendered email submitted to the provider",
  })
  @ApiParam({ name: "subscriberId", type: "string" })
  @ApiParam({ name: "emailId", type: "string" })
  @ApiResponse({ status: 200, type: GetSubscriberEmailResponseDto })
  @ApiResponse({ status: 404, description: "Subscriber or email not found" })
  async getSubscriberEmail(
    @CurrentEnvironment() environment: EnvironmentForUser,
    @Param("subscriberId") subscriberId: string,
    @Param("emailId") emailId: string,
    @Query() query: GetSubscriberEmailQueryDto,
  ): Promise<GetSubscriberEmailResponseDto> {
    return this.subscriberService.getSubscriberEmail(
      createDrizzleClient(),
      environment.id,
      subscriberId,
      emailId,
      query.inlineImages === "true",
    );
  }

  // Unlike GET /subscribers/:subscriberId, this also works for public IDs such as "tags".
  @Get(":subscriberId/details")
  @RequiresScope("subscribers:read")
  @ApiOperation({
    operationId: "getSubscriberDetails",
    summary: "Get subscriber details, including tags and email preferences",
  })
  @ApiParam({ name: "subscriberId", type: "string" })
  @ApiResponse({ status: 200, type: GetSubscriberResponseDto })
  @ApiResponse({ status: 404, description: "Subscriber not found" })
  async getSubscriberDetails(
    @CurrentEnvironment() environment: EnvironmentForUser,
    @Param("subscriberId") subscriberId: string,
  ): Promise<GetSubscriberResponseDto> {
    return this.getSubscriber(environment, subscriberId);
  }

  @Get(":subscriberId")
  @RequiresScope("subscribers:read")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: "getSubscriber",
    summary: "Get a subscriber",
    description: "Returns a single subscriber with their latest preferences",
  })
  @ApiParam({ name: "subscriberId", type: "string" })
  @ApiResponse({ status: 200, type: GetSubscriberResponseDto })
  @ApiResponse({ status: 404, description: "Subscriber not found" })
  async getSubscriber(
    @CurrentEnvironment() environment: EnvironmentForUser,
    @Param("subscriberId") subscriberId: string,
  ): Promise<GetSubscriberResponseDto> {
    const db = createDrizzleClient();

    return this.subscriberService.getSubscriber(
      db,
      environment.id,
      subscriberId,
    );
  }

  @Post()
  @RequiresScope("subscribers:write")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    operationId: "createSubscriber",
    summary: "Create a new subscriber",
    description:
      "Creates a new subscriber in the specified environment and initialises their preferences",
  })
  @ApiResponse({
    status: 201,
    type: CreateSubscriberResponseDto,
    description: "Subscriber created successfully",
  })
  @ApiResponse({
    status: 400,
    description: "Bad request - validation error or duplicate subscriber",
  })
  @ApiResponse({ status: 404, description: "Environment not found" })
  async createSubscriber(
    @CurrentUser() user: User | null,
    @CurrentEnvironment() environment: EnvironmentForUser,
    @Body() input: CreateSubscriberDto,
  ): Promise<CreateSubscriberResponseDto> {
    const db = createDrizzleClient();

    return this.subscriberService.createSubscriber(db, {
      environmentId: environment.id,
      publicId: input.publicId,
      email: input.email,
      phone: input.phone,
      externalId: input.externalId,
      firstName: input.firstName,
      lastName: input.lastName,
      name: input.name,
      attributes: input.attributes ?? null,
      emailPreference: input.preferences.email,
      createdBy: user?.id ?? null,
      createdVia: "api",
    });
  }

  @Post("bulk")
  @RequiresScope("subscribers:write")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: "bulkUpsertSubscribers",
    summary: "Bulk create or update subscribers",
    description:
      "Upserts up to 500 subscribers per request. Each row is matched to an existing subscriber by publicId, then externalId, then email (in that order); if none match, a new subscriber is created. Rows are processed independently, so one failing row does not fail the batch.",
  })
  @ApiResponse({ status: 200, type: BulkUpsertSubscribersResponseDto })
  @ApiResponse({ status: 404, description: "Environment not found" })
  async bulkUpsertSubscribers(
    @CurrentUser() user: User | null,
    @CurrentEnvironment() environment: EnvironmentForUser,
    @Body() input: BulkUpsertSubscribersDto,
  ): Promise<BulkUpsertSubscribersResponseDto> {
    const db = createDrizzleClient();

    return this.subscriberService.bulkUpsertSubscribers(
      db,
      environment.id,
      input.subscribers,
      user?.id ?? null,
      "api",
    );
  }

  @Patch(":subscriberId")
  @RequiresScope("subscribers:write")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: "updateSubscriber",
    summary: "Update a subscriber",
    description: "Updates subscriber fields. All fields are optional.",
  })
  @ApiParam({ name: "subscriberId", type: "string" })
  @ApiResponse({ status: 200, type: UpdateSubscriberResponseDto })
  @ApiResponse({ status: 404, description: "Subscriber not found" })
  async updateSubscriber(
    @CurrentUser() user: User | null,
    @CurrentEnvironment() environment: EnvironmentForUser,
    @Param("subscriberId") subscriberId: string,
    @Body() input: UpdateSubscriberDto,
  ): Promise<UpdateSubscriberResponseDto> {
    const db = createDrizzleClient();

    const subscriber = await subscriberRepo.getSubscriberByPublicId(
      db,
      environment.id,
      subscriberId,
    );
    if (!subscriber) {
      throw new NotFoundException("Subscriber not found");
    }

    return this.subscriberService.updateSubscriber(db, {
      subscriberId: subscriber.id,
      email: input.email,
      phone: input.phone,
      externalId: input.externalId,
      firstName: input.firstName,
      lastName: input.lastName,
      name: input.name,
      attributes: input.attributes,
      updatedBy: user?.id ?? null,
    });
  }

  @Delete(":subscriberId")
  @RequiresScope("subscribers:write")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: "deleteSubscriber",
    summary: "Delete a subscriber",
    description:
      "Soft-deletes a subscriber. The record is retained but excluded from all queries.",
  })
  @ApiParam({ name: "subscriberId", type: "string" })
  @ApiResponse({ status: 204, description: "Subscriber deleted" })
  @ApiResponse({ status: 404, description: "Subscriber not found" })
  async deleteSubscriber(
    @CurrentUser() user: User | null,
    @CurrentEnvironment() environment: EnvironmentForUser,
    @Param("subscriberId") subscriberId: string,
  ): Promise<void> {
    const db = createDrizzleClient();

    await this.subscriberService.deleteSubscriber(
      db,
      environment.id,
      subscriberId,
      user?.id ?? null,
    );
  }

  @Patch(":subscriberId/preferences")
  @RequiresScope("subscribers:write")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: "updateSubscriberPreferences",
    summary: "Update subscriber preferences",
    description:
      "Creates a new preference record with updated values (immutable pattern)",
  })
  @ApiParam({ name: "subscriberId", type: "string" })
  @ApiResponse({
    status: 200,
    type: UpdatePreferencesResponseDto,
    description: "Preferences updated successfully",
  })
  @ApiResponse({
    status: 404,
    description: "Subscriber or preferences not found",
  })
  async updatePreferences(
    @CurrentEnvironment() environment: EnvironmentForUser,
    @Param("subscriberId") subscriberId: string,
    @Body() input: UpdatePreferencesDto,
  ): Promise<UpdatePreferencesResponseDto> {
    const db = createDrizzleClient();

    const subscriber = await subscriberRepo.getSubscriberByPublicId(
      db,
      environment.id,
      subscriberId,
    );
    if (!subscriber) {
      throw new NotFoundException("Subscriber not found");
    }

    return this.subscriberService.updatePreferences(db, {
      subscriberId: subscriber.id,
      email: input.email,
    });
  }

  @Patch(":subscriberId/tags")
  @RequiresScope("subscribers:write")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: "changeSubscriberTags",
    summary: "Apply subscriber tag changes together",
  })
  @ApiParam({ name: "subscriberId", type: "string" })
  @ApiResponse({ status: 204, description: "Tags updated" })
  async changeTags(
    @CurrentUser() user: User | null,
    @CurrentEnvironment() environment: EnvironmentForUser,
    @Param("subscriberId") subscriberId: string,
    @Body() input: ChangeTagsDto,
  ): Promise<void> {
    await this.subscriberService.changeTags(
      createDrizzleClient(),
      environment.id,
      subscriberId,
      input,
      user?.id ?? null,
    );
  }

  @Post(":subscriberId/tags")
  @RequiresScope("subscribers:write")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: "addSubscriberTag",
    summary: "Add a tag to a subscriber",
    description:
      "Adds a tag to the subscriber. Adding a tag that's already present is a no-op.",
  })
  @ApiParam({ name: "subscriberId", type: "string" })
  @ApiResponse({ status: 200, type: TagResponseDto })
  @ApiResponse({ status: 404, description: "Subscriber not found" })
  async addTag(
    @CurrentUser() user: User | null,
    @CurrentEnvironment() environment: EnvironmentForUser,
    @Param("subscriberId") subscriberId: string,
    @Body() input: AddTagDto,
  ): Promise<TagResponseDto> {
    const db = createDrizzleClient();

    return this.subscriberService.addTag(
      db,
      environment.id,
      subscriberId,
      input.tag,
      user?.id ?? null,
    );
  }

  @Delete(":subscriberId/tags/:tag")
  @RequiresScope("subscribers:write")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: "removeSubscriberTag",
    summary: "Remove a tag from a subscriber",
  })
  @ApiParam({ name: "subscriberId", type: "string" })
  @ApiParam({ name: "tag", type: "string" })
  @ApiResponse({ status: 204, description: "Tag removed" })
  @ApiResponse({ status: 404, description: "Subscriber not found" })
  async removeTag(
    @CurrentEnvironment() environment: EnvironmentForUser,
    @Param("subscriberId") subscriberId: string,
    @Param("tag") tag: string,
  ): Promise<void> {
    const db = createDrizzleClient();

    await this.subscriberService.removeTag(
      db,
      environment.id,
      subscriberId,
      tag,
    );
  }
}
