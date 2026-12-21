import type { Job } from "bullmq";
import { OnWorkerEvent, Processor, WorkerHost } from "@nestjs/bullmq";
import { Injectable, Logger } from "@nestjs/common";
import { DelayedError } from "bullmq";

import { createDrizzleClient } from "@subscriber.dev/db/client";
import * as workflowRunRepo from "@subscriber.dev/db/repository/workflowRun.repo";

import type { WorkflowStepJobData } from "./workflow.constants.js";
import { BillingService } from "../billing/billing.service.js";
import { ManagedDelay } from "../managed/delivery.js";
import {
  handleRunStepJobFailed,
  processRunStepJob,
  WorkflowDeliveryInProgress,
} from "./processRunStep.js";
import { AcceptedEmailError } from "./sendEmailStep.js";
import { WORKFLOW_QUEUE_NAME } from "./workflow.constants.js";

@Processor(WORKFLOW_QUEUE_NAME, { concurrency: 5 })
@Injectable()
export class WorkflowProcessor extends WorkerHost {
  private readonly logger = new Logger(WorkflowProcessor.name);

  constructor(private readonly billing: BillingService) {
    super();
  }

  async process(job: Job<WorkflowStepJobData>, token?: string): Promise<void> {
    const db = createDrizzleClient();
    const { workflowReceipt, runStepId } = job.data;
    const persistReceipt = async (
      receipt: NonNullable<WorkflowStepJobData["workflowReceipt"]>,
    ) => {
      const step = await workflowRunRepo.getRunStepById(db, runStepId);
      if (!step) return;
      await workflowRunRepo.recordSentEmail(
        db,
        runStepId,
        receipt.providerMessageId,
        receipt.content,
        new Date(receipt.sentAt),
        receipt.token,
      );
      await workflowRunRepo.completeRunIfAllStepsTerminal(db, step.runId);
    };
    // Once the provider accepts, subsequent attempts only persist the receipt.
    try {
      if (workflowReceipt) {
        await persistReceipt(workflowReceipt);
        return;
      }
      await processRunStepJob(
        db,
        job.data.runStepId,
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
      if (error instanceof WorkflowDeliveryInProgress) {
        await job.moveToDelayed(Date.now() + 30000, token);
        throw new DelayedError();
      }
      if (!workflowReceipt) {
        if (!(error instanceof AcceptedEmailError) || !error.content)
          throw error;
        const receipt = {
          token: error.workflowToken,
          providerMessageId: error.providerMessageId,
          content: error.content,
          sentAt: new Date().toISOString(),
        };
        try {
          await job.updateData({ ...job.data, workflowReceipt: receipt });
        } catch {
          // Redis cannot hold the receipt. Try the database once more while
          // the worker still has the accepted message in memory.
          await persistReceipt(receipt);
          return;
        }
      }
      this.logger.error("Deferring accepted workflow email status write");
      await job.moveToDelayed(Date.now() + 30000, token);
      throw new DelayedError();
    }
  }

  @OnWorkerEvent("failed")
  async onFailed(job: Job<WorkflowStepJobData> | undefined, error: Error) {
    if (!job?.id) return;
    const db = createDrizzleClient();
    await handleRunStepJobFailed(db, job, error, this.logger);
  }
}
