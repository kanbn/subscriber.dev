import { BullModule } from "@nestjs/bullmq";
import { Module } from "@nestjs/common";

import { ImportsController } from "../imports/imports.controller.js";
import { ImportsProcessor, queueName } from "../imports/imports.processor.js";
import { WorkflowModule } from "../workflow/workflow.module.js";
import { ListsController, PreferenceController } from "./lists.controller.js";
import { SubscriberController } from "./subscriber.controller.js";
import { SubscriberService } from "./subscriber.service.js";
import { UnsubscribeController } from "./unsubscribe.controller.js";

@Module({
  imports: [WorkflowModule, BullModule.registerQueue({ name: queueName })],
  controllers: [
    ListsController,
    PreferenceController,
    ImportsController,
    SubscriberController,
    UnsubscribeController,
  ],
  providers: [ImportsProcessor, SubscriberService],
  exports: [SubscriberService],
})
export class SubscriberModule {}
