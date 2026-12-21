import { Module } from "@nestjs/common";

import { ManagedFeedbackController } from "../managed/feedback.controller.js";
import {
  ManagedController,
  ManagedVerifier,
} from "../managed/managed.controller.js";
import { IntegrationsController } from "./integrations.controller.js";
import { IntegrationsService } from "./integrations.service.js";

@Module({
  controllers: [
    IntegrationsController,
    ManagedController,
    ManagedFeedbackController,
  ],
  providers: [IntegrationsService, ManagedVerifier],
  exports: [IntegrationsService],
})
export class IntegrationsModule {}
