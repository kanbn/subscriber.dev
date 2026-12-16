import type { OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { Injectable, Logger } from "@nestjs/common";

import { createDrizzleClient } from "@subscriber.dev/db/client";
import * as workflowBroadcastRepo from "@subscriber.dev/db/repository/workflowBroadcast.repo";

import { WorkflowService } from "./workflow.service.js";

@Injectable()
export class DispatchRecovery implements OnModuleInit, OnModuleDestroy {
  private running = false;
  private timer?: NodeJS.Timeout;
  constructor(private readonly workflows: WorkflowService) {}
  onModuleInit() {
    this.timer = setInterval(() => void this.recover(), 30_000);
    this.timer.unref();
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }
  private async recover() {
    if (this.running) return;
    this.running = true;
    try {
      const db = createDrizzleClient();
      let after = 0;
      for (;;) {
        const page = await workflowBroadcastRepo.pendingDispatches(db, after);
        for (const row of page) {
          after = row.id;
          try {
            await this.workflows.recoverDispatch(db, row.id);
          } catch {
            Logger.warn(
              `Could not reconcile dispatch ${row.id}`,
              DispatchRecovery.name,
            );
          }
        }
        if (page.length < 100) break;
      }
      after = 0;
      for (;;) {
        const page = await workflowBroadcastRepo.pendingResumes(db, after);
        for (const row of page) {
          after = row.id;
          if (row.token) await this.workflows.queueResume(row.id, row.token);
        }
        if (page.length < 100) break;
      }
    } catch {
      Logger.warn("Could not check pending broadcasts", DispatchRecovery.name);
    } finally {
      this.running = false;
    }
  }
}
