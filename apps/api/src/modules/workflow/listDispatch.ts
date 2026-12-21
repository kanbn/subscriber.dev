import type { OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { Injectable, Logger, NotFoundException } from "@nestjs/common";

import { createDrizzleClient } from "@subscriber.dev/db/client";
import * as lists from "@subscriber.dev/db/repository/list.repo";

import { WorkflowService } from "./workflow.service.js";

@Injectable()
export class ListDispatch implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running = false;
  constructor(private readonly workflows: WorkflowService) {}
  onModuleInit() {
    this.timer = setInterval(() => void this.dispatch(), 5000);
    this.timer.unref();
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }
  async dispatch(db = createDrizzleClient()) {
    if (this.running) return;
    this.running = true;
    try {
      const batch = await lists.claim(db);
      for (const row of batch) {
        try {
          const {
            id,
            enabled,
            subscriberId,
            externalId,
            environmentId,
            key,
            workflowId,
            listId,
            revision,
            subscribed,
            channel,
            createdAt,
          } = row;
          if (enabled)
            await this.workflows.triggerWorkflow(db, environmentId, {
              key,
              subscriber: { publicId: subscriberId },
              triggeredBy: null,
              listEvent: { workflowId, listId, revision, subscribed },
              payload: {
                list: {
                  publicId: listId,
                  subscriberId,
                  externalId,
                  revision,
                  subscribed,
                  channel,
                  createdAt: createdAt.toISOString(),
                },
              },
              idempotencyKey: "list:" + revision + ":" + workflowId,
            });
          await lists.finish(db, id);
        } catch (error) {
          if (error instanceof NotFoundException)
            await lists.finish(db, row.id);
          else Logger.warn("List workflow will retry", ListDispatch.name);
        }
      }
    } catch {
      Logger.warn("Could not process subscription changes", ListDispatch.name);
    } finally {
      this.running = false;
    }
  }
}
