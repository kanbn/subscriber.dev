import { Readable } from "node:stream";
import {
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Put,
  StreamableFile,
  UseGuards,
} from "@nestjs/common";
import {
  ApiExcludeEndpoint,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";
import { createZodDto } from "nestjs-zod";
import { z } from "zod";

import type { EnvironmentForUser } from "@subscriber.dev/db/repository/subscriber.repo";
import { createDrizzleClient } from "@subscriber.dev/db/client";
import * as lists from "@subscriber.dev/db/repository/list.repo";
import * as subscribers from "@subscriber.dev/db/repository/subscriber.repo";
import { verifyEmailUnsubscribeToken } from "@subscriber.dev/shared/utils";

import { CurrentEnvironment } from "../../common/decorators/current-environment.decorator.js";
import { CurrentUser } from "../../common/decorators/current-user.decorator.js";
import { RequiresScope } from "../../common/environmentKey.js";
import { AuthGuard } from "../../common/guards/auth.guard.js";
import { EnvironmentAccessGuard } from "../../common/guards/environment-access.guard.js";
import { SubscriberService } from "./subscriber.service.js";

const input = z.strictObject({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).default(""),
  visible: z.boolean().default(true),
});
const info = z.object({
  publicId: z.string(),
  name: z.string(),
  description: z.string(),
  visible: z.boolean(),
});
const status = z.object({
  subscribed: z.boolean().nullable(),
  revision: z.string().nullable(),
});
class ListInputDto extends createZodDto(input) {}
class ListInfoDto extends createZodDto(info) {}
class ListsDto extends createZodDto(
  z.object({
    lists: z.array(
      info.extend({ subscribed: z.number(), unsubscribed: z.number() }),
    ),
  }),
) {}
class SubscriptionsDto extends createZodDto(
  z.object({
    lists: z.array(info.extend(status.shape)),
    history: z.array(
      z.object({
        name: z.string(),
        channel: z.string(),
        source: z.string(),
        subscribed: z.boolean(),
        createdAt: z.string(),
      }),
    ),
  }),
) {}
class SubscriptionDto extends createZodDto(
  z.object({ subscribed: z.boolean(), revision: z.string() }),
) {}
class SubscriptionInputDto extends createZodDto(
  z
    .strictObject({
      subscriberId: z
        .string()
        .min(1)
        .optional()
        .describe("Subscriber public ID. Supply this or externalId."),
      externalId: z.string().min(1).optional(),
      channel: z.literal("email").default("email"),
      subscribed: z.boolean(),
      revision: z
        .string()
        .min(1)
        .optional()
        .describe(
          "Required to reverse a previous opt-out. Supply only after obtaining fresh consent.",
        ),
    })
    .refine((x) => !!x.subscriberId !== !!x.externalId, {
      message: "Provide a subscriber ID or external ID.",
    }),
) {}
function missing(): never {
  throw new NotFoundException("List or subscriber unavailable.");
}
async function save(env: number, body: ListInputDto, id?: string) {
  try {
    return (
      (await lists.save(createDrizzleClient(), env, body, id)) ?? missing()
    );
  } catch (error) {
    if (
      error instanceof Error &&
      error.cause &&
      typeof error.cause === "object" &&
      "code" in error.cause &&
      error.cause.code === "23505"
    )
      throw new ConflictException("A list with this name already exists.");
    throw error;
  }
}
function cell(value: string | null) {
  const text = (value ?? "")
    .replace(/^(?=[=+@\-\t\r\n])/, "'")
    .replaceAll('"', '""');
  return '"' + text + '"';
}
async function* exportRows(env: number, listId: string) {
  const db = createDrizzleClient();
  let cursor = 0;
  yield "email,externalId,name,listStatus,subscribed\r\n";
  for (;;) {
    const rows = await lists.exportPage(db, env, listId, cursor);
    for (const row of rows) {
      yield [
        cell(row.email),
        cell(row.externalId),
        cell(row.name),
        row.subscribed ? "subscribed" : "unsubscribed",
        row.globalEmail ? "yes" : "no",
      ].join(",") + "\r\n";
      cursor = row.cursor;
    }
    if (rows.length < 1000) return;
  }
}
@ApiTags("Lists")
@Controller("lists")
@UseGuards(AuthGuard, EnvironmentAccessGuard)
export class ListsController {
  @Get()
  @RequiresScope("subscribers:read")
  @ApiOperation({
    operationId: "getLists",
    summary: "List email subscription counts",
  })
  @ApiResponse({ status: 200, type: ListsDto })
  async all(@CurrentEnvironment() env: EnvironmentForUser) {
    return { lists: await lists.all(createDrizzleClient(), env.id) };
  }
  @Post()
  @RequiresScope("subscribers:write")
  @ApiOperation({ operationId: "createList", summary: "Create a list" })
  @ApiResponse({ status: 201, type: ListInfoDto })
  create(
    @CurrentEnvironment() env: EnvironmentForUser,
    @Body() body: ListInputDto,
  ) {
    return save(env.id, body);
  }
  @Put(":listId")
  @RequiresScope("subscribers:write")
  @ApiOperation({ operationId: "updateList", summary: "Replace list details" })
  @ApiResponse({ status: 200, type: ListInfoDto })
  update(
    @CurrentEnvironment() env: EnvironmentForUser,
    @Param("listId") id: string,
    @Body() body: ListInputDto,
  ) {
    return save(env.id, body, id);
  }
  @Get(":listId/export")
  @RequiresScope("subscribers:read")
  @Header("Cache-Control", "no-store")
  @ApiExcludeEndpoint()
  async exportList(
    @CurrentEnvironment() env: EnvironmentForUser,
    @Param("listId") id: string,
  ) {
    if (
      !(await lists.topics(createDrizzleClient(), env.id)).some(
        (l) => l.publicId === id,
      )
    )
      missing();
    return new StreamableFile(Readable.from(exportRows(env.id, id)), {
      type: "text/csv; charset=utf-8",
      disposition: 'attachment; filename="list.csv"',
    });
  }
  @Delete(":listId")
  @HttpCode(204)
  @RequiresScope("subscribers:write")
  @ApiOperation({
    operationId: "archiveList",
    summary: "Archive a list and block delivery",
  })
  @ApiResponse({ status: 204 })
  async archive(
    @CurrentEnvironment() env: EnvironmentForUser,
    @Param("listId") id: string,
  ) {
    if (!(await lists.archive(createDrizzleClient(), env.id, id))) missing();
  }
  @Get("subscriptions/:subscriberId")
  @RequiresScope("subscribers:read")
  @ApiOperation({
    operationId: "getListSubscriptions",
    summary: "Read email subscriptions and recent list changes",
  })
  @ApiResponse({ status: 200, type: SubscriptionsDto })
  async subscriptions(
    @CurrentEnvironment() env: EnvironmentForUser,
    @Param("subscriberId") id: string,
  ) {
    const db = createDrizzleClient();
    const person = await subscribers.getSubscriberByPublicId(db, env.id, id);
    if (!person) missing();
    return {
      lists: await lists.subscriptions(db, env.id, person.id),
      history: await lists.history(db, env.id, person.id),
    };
  }
  @Put(":listId/subscriptions")
  @RequiresScope("subscribers:write")
  @ApiOperation({
    operationId: "setListSubscription",
    summary:
      "Subscribe or unsubscribe one contact without changing global preferences",
  })
  @ApiResponse({ status: 200, type: SubscriptionDto })
  async change(
    @CurrentEnvironment() env: EnvironmentForUser,
    @Param("listId") id: string,
    @Body() body: SubscriptionInputDto,
    @CurrentUser() user: unknown,
  ) {
    const result = await lists.change(
      createDrizzleClient(),
      env.id,
      id,
      body,
      user ? "dashboard" : "api",
    );
    if (result === "missing") missing();
    if (result === "conflict")
      throw new ConflictException(
        "Consent has changed. Review the latest preference and confirm fresh consent before resubscribing.",
      );
    return result;
  }
}
class PreferenceRequestDto extends createZodDto(
  z.strictObject({
    token: z.string().min(1),
    unsubscribe: z.string().min(1).optional(),
    all: z.boolean().optional(),
  }),
) {}
class PreferenceViewDto extends createZodDto(
  z.object({
    email: z.boolean(),
    target: z.string().nullable(),
    lists: z.array(
      z.object({
        publicId: z.string(),
        name: z.string(),
        description: z.string(),
        subscribed: z.boolean(),
      }),
    ),
  }),
) {}
@Controller()
export class PreferenceController {
  constructor(private readonly service: SubscriberService) {}
  // Forwarded, long-lived unsubscribe links may reduce consent only.
  @Post("unsubscribe/preferences")
  @HttpCode(200)
  @ApiOperation({ operationId: "emailPreferences" })
  @ApiResponse({ status: 200, type: PreferenceViewDto })
  async preferences(@Body() body: PreferenceRequestDto) {
    const token = await verifyEmailUnsubscribeToken(body.token);
    if (!token) missing();
    const db = createDrizzleClient();
    const { environmentId: env, subscriberPublicId: id } = token;
    const person = await subscribers.getSubscriberByPublicId(db, env, id);
    if (!person) missing();
    if (body.all) await this.service.unsubscribeByToken(db, body.token, true);
    else if (body.unsubscribe) {
      const result = await lists.change(
        db,
        env,
        body.unsubscribe,
        { subscriberId: id, channel: "email", subscribed: false },
        "preferences",
      );
      if (typeof result === "string") missing();
    }
    const current = await subscribers.getLatestPreferences(db, person.id);
    const rows = await lists.subscriptions(db, env, person.id, true);
    return {
      email: current?.email ?? true,
      target: token.listId ?? null,
      lists: rows
        .filter((r) => r.subscribed !== null)
        .map(({ name, description, publicId, subscribed }) => ({
          name,
          description,
          publicId,
          subscribed: !!subscribed,
        })),
    };
  }
}
