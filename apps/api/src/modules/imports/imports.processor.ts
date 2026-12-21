import { Readable } from "node:stream";
import type { OnModuleInit } from "@nestjs/common";
import type { Job, Queue } from "bullmq";
import { InjectQueue, Processor, WorkerHost } from "@nestjs/bullmq";
import { Injectable } from "@nestjs/common";
import { CsvError, parse } from "csv-parse";

import type { dbClient } from "@subscriber.dev/db/client";
import type { Row } from "@subscriber.dev/shared/subscriberCsv";
import { createDrizzleClient } from "@subscriber.dev/db/client";
import * as repo from "@subscriber.dev/db/repository/importJob.repo";
import {
  mappingIssues,
  parseContact,
} from "@subscriber.dev/shared/subscriberCsv";

import { WorkflowService } from "../workflow/workflow.service.js";
import { privateStorage } from "./storage.js";

export const queueName = "subscriber-imports";
export function enqueue(queue: Queue, job: repo.ImportJob) {
  return queue.add(
    job.status,
    { publicId: job.publicId },
    {
      jobId: job.publicId + "-" + job.status,
      attempts: 4,
      backoff: { type: "exponential", delay: 2000 },
      removeOnComplete: true,
      removeOnFail: true,
    },
  );
}
class FileIssue extends Error {}
async function* decode(stream: ReadableStream<Uint8Array>) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let carry = "";
  for await (const chunk of stream) {
    let text = carry + decoder.decode(chunk, { stream: true });
    carry = text.endsWith("\r") ? "\r" : "";
    if (carry) text = text.slice(0, -1);
    yield text.replace(/\r\n?/g, "\n");
  }
  yield (carry + decoder.decode()).replace(/\r/g, "\n");
}
export async function validateFile(
  db: dbClient,
  job: repo.ImportJob,
  stream: ReadableStream<Uint8Array>,
) {
  const parser = parse({
    bom: true,
    skip_empty_lines: true,
    trim: true,
    max_record_size: 1024 * 1024,
    info: true,
  });
  const records = Readable.from(decode(stream)).compose(
    parser,
  ) as AsyncIterable<{ record: string[]; info: { lines: number } }>;
  let headers: string[] | undefined;
  let count = 0;
  let batch: { line: number; data: Row; error: string | null }[] = [];
  for await (const { record: values, info } of records) {
    const line = values.reduce(
      (start, value) => start - (value.match(/\n/g)?.length ?? 0),
      info.lines,
    );
    if (!headers) {
      headers = values;
      const issues = mappingIssues({ headers, fields: job.fields });
      if (
        (!job.listId && job.fields.includes("listStatus")) ||
        headers.length !== job.fields.length ||
        headers.some((h) => !h.trim()) ||
        issues.length
      )
        throw new FileIssue(
          "Check your column mappings and subscription fields.",
        );
      continue;
    }
    batch.push({ line, ...parseContact(job.fields, values) });
    count++;
    if (batch.length === 500) {
      if (!(await repo.stage(db, job, batch))) return;
      batch = [];
    }
  }
  if (!count)
    throw new FileIssue("Include a header and at least one subscriber.");
  if (batch.length && !(await repo.stage(db, job, batch))) return;
  await repo.finishCheck(db, job);
}

@Processor(queueName, { concurrency: 3 })
@Injectable()
export class ImportsProcessor extends WorkerHost implements OnModuleInit {
  constructor(
    @InjectQueue(queueName) private readonly queue: Queue,
    private readonly workflows: WorkflowService,
  ) {
    super();
  }
  async onModuleInit() {
    for (const name of ["maintenance", "recover", "objects"]) {
      await this.queue.upsertJobScheduler(
        "imports-" + name,
        { every: 60000 },
        { name, opts: { removeOnComplete: true, removeOnFail: 20 } },
      );
    }
  }
  async process(task: Job<{ publicId: string }>) {
    const db = createDrizzleClient();
    if (task.name === "recover") {
      for (const job of await repo.stalled(db)) await enqueue(this.queue, job);
      return;
    }
    if (task.name === "maintenance") {
      for (const job of await repo.maintenance(db)) await repo.clean(db, job);
      return;
    }
    if (task.name === "objects") {
      const results = await Promise.allSettled(
        (await repo.claimObjects(db)).map(async (item) => {
          await privateStorage().remove(item.publicId);
          await repo.removed(db, item.publicId);
        }),
      );
      if (results.some((r) => r.status === "rejected"))
        throw new Error("Import object cleanup scheduled for retry.");
      return;
    }
    let job = await repo.find(db, task.data.publicId);
    if (job?.status !== task.name) return;
    if (job.status === "checking") {
      const claimed = await repo.resetCheck(db, job);
      if (!claimed) return;
      job = claimed;
    }
    try {
      if (job.status === "checking") {
        await validateFile(
          db,
          job,
          await privateStorage().read(job.publicId, job.size),
        );
      } else if (job.status === "importing") {
        for (;;) {
          const result = await repo.applyNext(db, job);
          if (!result) return;
          if (result.jobIds.length)
            await this.workflows.removeCancelledJobs(result.jobIds);
          if (result.done) return;
        }
      }
    } catch (error) {
      if (
        error instanceof FileIssue ||
        error instanceof CsvError ||
        (error instanceof TypeError &&
          "code" in error &&
          error.code === "ERR_ENCODING_INVALID_ENCODED_DATA")
      ) {
        await repo.transition(
          db,
          job,
          "failed",
          error instanceof FileIssue
            ? error.message
            : "Check the CSV encoding, quotes, column counts and row lengths.",
        );
        return;
      }
      if (task.attemptsMade + 1 >= (task.opts.attempts ?? 1))
        await repo.transition(
          db,
          job,
          "failed",
          "Import interrupted. Completed batches were saved. Upload the file again to retry.",
        );
      // Do not copy SQL parameters or uploaded data into Redis.
      throw new Error("Subscriber import failed");
    }
  }
}
