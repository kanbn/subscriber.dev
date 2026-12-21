import { Readable } from "node:stream";
import type { Queue } from "bullmq";
import { InjectQueue } from "@nestjs/bullmq";
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Header,
  NotFoundException,
  Param,
  Post,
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
import * as repo from "@subscriber.dev/db/repository/importJob.repo";
import { topics } from "@subscriber.dev/db/repository/list.repo";
import { importStates } from "@subscriber.dev/db/schema";
import { csvFields, maxCsvBytes } from "@subscriber.dev/shared/subscriberCsv";

import type { User } from "../../common/interfaces/user.interface.js";
import { CurrentEnvironment } from "../../common/decorators/current-environment.decorator.js";
import { CurrentUser } from "../../common/decorators/current-user.decorator.js";
import { AuthGuard } from "../../common/guards/auth.guard.js";
import { EnvironmentAccessGuard } from "../../common/guards/environment-access.guard.js";
import { enqueue, queueName } from "./imports.processor.js";
import { privateStorage } from "./storage.js";

class UploadCsvDto extends createZodDto(
  z.object({
    filename: z
      .string()
      .trim()
      .min(1)
      .max(255)
      .refine((value) => !value.includes("\0")),
    size: z.int().positive().max(maxCsvBytes),
    listId: z.string().min(1).optional(),
    fields: z
      .array(z.enum(csvFields.map(([key]) => key)))
      .min(1)
      .max(100),
  }),
) {}
class UploadCsvResponseDto extends createZodDto(
  z.object({ publicId: z.string(), uploadUrl: z.string() }),
) {}
const summary = z.object({
  publicId: z.string(),
  status: z.enum(importStates),
  filename: z.string(),
  total: z.number(),
  invalid: z.number(),
  created: z.number(),
  processed: z.number(),
  listId: z.string().nullish(),
  optedIn: z.number(),
  optOuts: z.number(),
  message: z.string().nullable(),
  createdAt: z.string(),
  expiresAt: z.string(),
});
class ImportHistoryDto extends createZodDto(
  z.object({ imports: z.array(summary) }),
) {}
class ImportActionDto extends createZodDto(
  z.object({
    action: z.enum(["check", "start", "cancel"]),
    confirmOptIn: z.boolean().optional(),
  }),
) {}
class ImportActionResponseDto extends createZodDto(
  z.object({ status: z.enum(importStates) }),
) {}

async function* errorFile(job: repo.ImportJob) {
  yield "line,error,email,external_id,name,first_name,last_name,phone,unsubscribed" +
    (job.listId ? ",listStatus" : "") +
    "\r\n";
  let after = 0;
  for (;;) {
    const page = await repo.errors(createDrizzleClient(), job, after);
    if (!page.length) return;
    for (const { line, error, data } of page) {
      const cells = [
        error,
        data.email,
        data.externalId,
        data.name,
        data.firstName,
        data.lastName,
        data.phone,
        error?.includes("subscription status")
          ? ""
          : data.optOut
            ? "yes"
            : "no",
        ...(job.listId
          ? [
              error?.includes("subscription status")
                ? ""
                : data.listOptOut
                  ? "unsubscribed"
                  : "subscribed",
            ]
          : []),
      ];
      yield line +
        "," +
        cells
          .map(
            (value) =>
              '"' +
              (value ?? "").replace(/^(?=[=+@-])/, "'").replaceAll('"', '""') +
              '"',
          )
          .join(",") +
        "\r\n";
      after = line;
    }
  }
}
@ApiTags("Subscriber imports")
@Controller("subscriber-imports")
@UseGuards(AuthGuard, EnvironmentAccessGuard)
export class ImportsController {
  constructor(@InjectQueue(queueName) private readonly queue: Queue) {}
  @Get()
  @ApiOperation({ operationId: "subscriberImportHistory" })
  @ApiResponse({ status: 200, type: ImportHistoryDto })
  async history(
    @CurrentEnvironment() env: EnvironmentForUser,
  ): Promise<ImportHistoryDto> {
    const jobs = await repo.history(createDrizzleClient(), env.id);
    return {
      imports: jobs.map((job) =>
        summary.parse({
          ...job,
          createdAt: job.createdAt.toISOString(),
          expiresAt: job.expiresAt.toISOString(),
        }),
      ),
    };
  }
  @Post()
  @Header("Cache-Control", "no-store")
  @ApiOperation({ operationId: "reserveSubscriberImport" })
  @ApiResponse({ status: 201, type: UploadCsvResponseDto })
  async upload(
    @CurrentEnvironment() env: EnvironmentForUser,
    @CurrentUser() user: User,
    @Body() body: UploadCsvDto,
  ): Promise<UploadCsvResponseDto> {
    if (body.fields.includes("listStatus") && !body.listId)
      throw new BadRequestException("Choose a list for List status.");
    if (
      body.listId &&
      !(await topics(createDrizzleClient(), env.id)).some(
        (l) => l.publicId === body.listId,
      )
    )
      throw new NotFoundException("List unavailable.");
    const storage = privateStorage();
    const job = (
      await repo.reserve(createDrizzleClient(), {
        ...body,
        environmentId: env.id,
        createdBy: user.id,
      })
    ).at(0);
    if (!job)
      throw new ConflictException("Finish or cancel the active import first.");
    return {
      publicId: job.publicId,
      uploadUrl: await storage.sign(job.publicId, job.size),
    };
  }
  @Post(":publicId")
  @ApiOperation({ operationId: "changeSubscriberImport" })
  @ApiResponse({ status: 201, type: ImportActionResponseDto })
  async change(
    @CurrentEnvironment() env: EnvironmentForUser,
    @Param("publicId") id: string,
    @Body() body: ImportActionDto,
  ): Promise<ImportActionResponseDto> {
    const db = createDrizzleClient();
    const job = await repo.find(db, id, env.id);
    if (!job) throw new NotFoundException();
    if (
      body.action === "start" &&
      (job.optedIn > 0 || job.listId) &&
      body.confirmOptIn !== true
    )
      throw new BadRequestException(
        "Confirm permission to email new subscribers.",
      );
    const status =
      body.action === "check" && job.status === "uploading"
        ? "checking"
        : body.action === "start" &&
            job.status === "ready" &&
            job.total > job.invalid
          ? "importing"
          : body.action === "cancel" &&
              ["uploading", "checking", "ready", "importing"].includes(
                job.status,
              )
            ? "cancelled"
            : null;
    if (!status) throw new ConflictException("Refresh the import status.");
    const next = await repo.transition(
      db,
      job,
      status,
      null,
      body.confirmOptIn,
    );
    if (!next) throw new ConflictException("Refresh the import status.");
    if (status !== "cancelled") await enqueue(this.queue, next);
    return { status };
  }
  @Get(":publicId/errors")
  @ApiExcludeEndpoint()
  @Header("Cache-Control", "no-store")
  async download(
    @CurrentEnvironment() env: EnvironmentForUser,
    @Param("publicId") id: string,
  ) {
    const job = await repo.find(createDrizzleClient(), id, env.id);
    if (!job?.invalid || job.expiresAt <= new Date())
      throw new NotFoundException();
    return new StreamableFile(Readable.from(errorFile(job)), {
      type: "text/csv; charset=utf-8",
      disposition: 'attachment; filename="import-errors.csv"',
    });
  }
}
