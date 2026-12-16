import type { Job } from "bullmq";
import {
  InjectQueue,
  OnWorkerEvent,
  Processor,
  WorkerHost,
} from "@nestjs/bullmq";
import { Injectable, Logger } from "@nestjs/common";
import { DelayedError, Queue } from "bullmq";

import { createDrizzleClient } from "@subscriber.dev/db/client";
import * as workflowBroadcastRepo from "@subscriber.dev/db/repository/workflowBroadcast.repo";

import type { AudienceCondition } from "./audienceQuery.js";
import type {
  BroadcastDispatchJobData,
  BroadcastSetupJobData,
} from "./workflow.constants.js";
import { resolveAudienceSubscriberIds } from "./audienceQuery.js";
import {
  BROADCAST_DISPATCH_QUEUE_NAME,
  BROADCAST_SETUP_JOB_NAME,
  BROADCAST_SETUP_QUEUE_NAME,
} from "./workflow.constants.js";

const SETUP_JOB_CHUNK_SIZE = 2000;

export function sendWindowOffsetMs(
  index: number,
  total: number,
  sendOverMs: number | null,
): number {
  if (!sendOverMs || total <= 1) return 0;
  return Math.floor((index * sendOverMs) / total);
}

@Processor(BROADCAST_DISPATCH_QUEUE_NAME, { concurrency: 3 })
@Injectable()
export class BroadcastDispatchProcessor extends WorkerHost {
  private readonly logger = new Logger(BroadcastDispatchProcessor.name);

  constructor(
    @InjectQueue(BROADCAST_SETUP_QUEUE_NAME) private readonly setupQueue: Queue,
  ) {
    super();
  }

  async process(
    job: Job<BroadcastDispatchJobData>,
    token?: string,
  ): Promise<void> {
    if (!job.data.recordFailureOnly) {
      try {
        return await this.dispatch(job);
      } catch (error) {
        if (job.attemptsMade + 1 < (job.opts.attempts ?? 1)) throw error;
        this.logger.error("Broadcast dispatch exhausted retries", error);
      }
    }
    // Persist the terminal state before acknowledging the job. A database
    // outage must not cause another fan-out after the last dispatch attempt.
    try {
      await workflowBroadcastRepo.markBroadcastFailed(
        createDrizzleClient(),
        job.data.broadcastId,
      );
    } catch (error) {
      this.logger.error(
        "Deferring broadcast dispatch failure recording",
        error,
      );
      if (!job.data.recordFailureOnly)
        await job.updateData({ ...job.data, recordFailureOnly: true });
      await job.moveToDelayed(Date.now() + 60_000, token);
      throw new DelayedError();
    }
  }
  private async dispatch(job: Job<BroadcastDispatchJobData>): Promise<void> {
    const db = createDrizzleClient();
    const broadcast = await workflowBroadcastRepo.getBroadcastById(
      db,
      job.data.broadcastId,
    );
    if (
      !broadcast ||
      broadcast.matchedCount != null ||
      broadcast.status === "cancelled" ||
      broadcast.status === "failed" ||
      broadcast.status === "draft"
    )
      return;

    const frozen = await workflowBroadcastRepo.getDispatchAudience(
      db,
      broadcast.id,
    );
    // Only historical workflow sends predate snapshots. Never expand a new
    // broadcast to a different audience if its snapshot is unavailable.
    if (frozen === undefined && broadcast.revision > 0)
      throw new Error("Missing broadcast recipient snapshot");
    const subscriberIds =
      frozen ??
      (await resolveAudienceSubscriberIds(
        db,
        broadcast.environmentId,
        broadcast.audienceQuery as AudienceCondition,
      ));

    const total = subscriberIds.length;
    for (let i = 0; i < total; i += SETUP_JOB_CHUNK_SIZE) {
      const chunk = subscriberIds.slice(i, i + SETUP_JOB_CHUNK_SIZE);
      await this.setupQueue.addBulk(
        chunk.map((subscriberId, j) => ({
          name: BROADCAST_SETUP_JOB_NAME,
          data: {
            broadcastId: broadcast.id,
            subscriberId,
            startDelayMs: sendWindowOffsetMs(
              i + j,
              total,
              broadcast.sendOverMs,
            ),
          } satisfies BroadcastSetupJobData,
          opts: {
            jobId: `broadcast-${broadcast.id}-dispatch-${job.id}-subscriber-${subscriberId}`,
            attempts: 3,
            backoff: { type: "exponential" as const, delay: 60_000 },
            removeOnComplete: true,
            removeOnFail: 1000,
          },
        })),
      );
    }

    await workflowBroadcastRepo.markBroadcastDispatched(
      db,
      broadcast.id,
      total,
    );
  }

  @OnWorkerEvent("failed")
  async onFailed(job: Job<BroadcastDispatchJobData> | undefined, error: Error) {
    if (!job?.id) return;
    this.logger.error(
      `Broadcast dispatch job ${job.id} failed: ${error.message}`,
    );

    if (job.attemptsMade >= (job.opts.attempts ?? 1)) {
      try {
        const db = createDrizzleClient();
        await workflowBroadcastRepo.markBroadcastFailed(
          db,
          job.data.broadcastId,
        );
      } catch (recordError) {
        this.logger.error(
          `Couldn't mark broadcast ${job.data.broadcastId} failed: ${recordError instanceof Error ? recordError.message : String(recordError)}`,
        );
      }
    }
  }
}
