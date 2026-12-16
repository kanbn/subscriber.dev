import type { Job } from "bullmq";
import { InjectQueue, Processor, WorkerHost } from "@nestjs/bullmq";
import { Injectable } from "@nestjs/common";
import { DelayedError, Queue } from "bullmq";

import { createDrizzleClient } from "@subscriber.dev/db/client";
import * as workflowBroadcastRepo from "@subscriber.dev/db/repository/workflowBroadcast.repo";

import type {
  BroadcastResumeJobData,
  WorkflowStepJobData,
} from "./workflow.constants.js";
import {
  BROADCAST_RESUME_QUEUE_NAME,
  BROADCAST_STEPS_QUEUE_NAME,
} from "./workflow.constants.js";

const RESCHEDULE_BATCH_SIZE = 500;

@Processor(BROADCAST_RESUME_QUEUE_NAME, { concurrency: 1 })
@Injectable()
export class BroadcastResumeProcessor extends WorkerHost {
  constructor(
    @InjectQueue(BROADCAST_STEPS_QUEUE_NAME)
    private readonly stepsQueue: Queue<WorkflowStepJobData>,
  ) {
    super();
  }

  async process(
    job: Job<BroadcastResumeJobData>,
    token?: string,
  ): Promise<void> {
    const db = createDrizzleClient();
    const { broadcastId, resumeToken, secondPass } = job.data;
    if (resumeToken) {
      const broadcast = await workflowBroadcastRepo.getBroadcastById(
        db,
        broadcastId,
      );
      if (
        broadcast?.resumeToken !== resumeToken ||
        !["pending", "queued"].includes(broadcast.status)
      )
        return;
    }
    const steps = await workflowBroadcastRepo.listPendingStepsForBroadcast(
      db,
      job.data.broadcastId,
    );

    for (let i = 0; i < steps.length; i += RESCHEDULE_BATCH_SIZE) {
      const batch = steps.slice(i, i + RESCHEDULE_BATCH_SIZE);
      await Promise.all(
        batch.map(async (step) => {
          if (!step.bullJobId) return;
          const sendJob = await this.stepsQueue.getJob(step.bullJobId);
          if (!sendJob || sendJob.data.accepted || !(await sendJob.isDelayed()))
            return;
          if (!sendJob.data.parked && sendJob.attemptsMade > 0) return;
          // Only the delivery worker clears parked. A failed changeDelay must
          // leave this job eligible for the next reschedule attempt.
          await sendJob.changeDelay(
            Math.max(0, step.scheduledAt.getTime() - Date.now()),
          );
        }),
      );
    }
    // Catch jobs still parking during the first pass. Keep the durable token
    // until both passes succeed, even if Redis drops the job between passes.
    if (!resumeToken) return;
    if (!secondPass) {
      await job.updateData({ ...job.data, secondPass: true });
      await job.moveToDelayed(Date.now() + 60_000, token);
      throw new DelayedError();
    }
    await workflowBroadcastRepo.finishResume(db, broadcastId, resumeToken);
  }
}
