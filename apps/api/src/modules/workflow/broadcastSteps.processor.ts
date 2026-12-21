import type { Job } from "bullmq";
import { OnWorkerEvent, Processor, WorkerHost } from "@nestjs/bullmq";
import { Injectable, Logger } from "@nestjs/common";
import { DelayedError } from "bullmq";

import { createDrizzleClient } from "@subscriber.dev/db/client";
import * as workflowBroadcastRepo from "@subscriber.dev/db/repository/workflowBroadcast.repo";

import type { WorkflowStepJobData } from "./workflow.constants.js";
import { BillingService } from "../billing/billing.service.js";
import { ManagedDelay } from "../managed/delivery.js";
import { handleRunStepJobFailed, processRunStepJob } from "./processRunStep.js";
import { AcceptedEmailError } from "./sendEmailStep.js";
import { BROADCAST_STEPS_QUEUE_NAME } from "./workflow.constants.js";

const PAUSED_HOLD_MS = 24 * 60 * 60 * 1000;
const PAUSED_HOLD_JITTER_MS = 6 * 60 * 60 * 1000;

@Processor(BROADCAST_STEPS_QUEUE_NAME, {
  concurrency: 20,
  limiter: { max: 20, duration: 1000 },
})
@Injectable()
export class BroadcastStepsProcessor extends WorkerHost {
  private readonly logger = new Logger(BroadcastStepsProcessor.name);

  constructor(private readonly billing: BillingService) {
    super();
  }

  async process(job: Job<WorkflowStepJobData>, token?: string): Promise<void> {
    const db = createDrizzleClient();
    const { runStepId } = job.data;

    if (job.data.accepted) {
      try {
        await workflowBroadcastRepo.saveAcceptedDelivery(
          db,
          runStepId,
          job.data.accepted,
        );
      } catch (error) {
        this.logger.error("Deferring accepted broadcast status write", error);
        await job.moveToDelayed(Date.now() + 30000, token);
        throw new DelayedError();
      }
      return;
    }
    const claim = await workflowBroadcastRepo.beginDelivery(db, runStepId);
    if (claim.state === "stop") return;
    if (claim.state === "hold") {
      await job.updateData({ ...job.data, parked: true });
      await job.moveToDelayed(
        Date.now() +
          PAUSED_HOLD_MS +
          Math.floor(Math.random() * PAUSED_HOLD_JITTER_MS),
        token,
      );
      throw new DelayedError();
    }
    if (claim.state === "scheduled" || claim.state === "busy") {
      await job.moveToDelayed(
        claim.state === "busy"
          ? Date.now() + 30000
          : claim.scheduledAt.getTime(),
        token,
      );
      throw new DelayedError();
    }
    const heartbeat = setInterval(() => {
      void workflowBroadcastRepo
        .refreshDelivery(db, runStepId, claim.token)
        .catch((error: unknown) =>
          this.logger.error("Could not renew broadcast delivery", error),
        );
    }, 60_000);
    heartbeat.unref();
    let release = true;
    try {
      if (job.data.parked) await job.updateData({ ...job.data, parked: false });
      await processRunStepJob(
        db,
        runStepId,
        (environmentId, subscriberId) =>
          this.billing.skipSendReason(db, environmentId, subscriberId),
        (environmentId) => this.billing.showsPoweredBy(db, environmentId),
      );
    } catch (error) {
      if (error instanceof ManagedDelay) {
        await job.moveToDelayed(
          Date.now() + error.delayMs + Math.floor(Math.random() * 200),
          token,
        );
        throw new DelayedError();
      }
      if (!(error instanceof AcceptedEmailError)) throw error;
      // Keep the claim even if Redis fails. An orphaned claim expires as
      // unknown rather than authorising another send.
      release = false;
      await job.updateData({
        ...job.data,
        accepted: {
          token: claim.token,
          providerMessageId: error.providerMessageId,
          content: error.content,
          sentAt: new Date().toISOString(),
        },
      });
      await job.moveToDelayed(Date.now() + 30000, token);
      throw new DelayedError();
    } finally {
      clearInterval(heartbeat);
      if (release)
        await workflowBroadcastRepo.finishDelivery(db, runStepId, claim.token);
    }
  }

  @OnWorkerEvent("failed")
  async onFailed(job: Job<WorkflowStepJobData> | undefined, error: Error) {
    if (!job?.id) return;
    const db = createDrizzleClient();
    await handleRunStepJobFailed(db, job, error, this.logger);
  }
}
