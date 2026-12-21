import { Module } from "@nestjs/common";

import { UserModule } from "../user/user.module.js";
import { TeamController } from "./team.controller.js";
import { WorkspaceController } from "./workspace.controller.js";
import { WorkspaceService } from "./workspace.service.js";

@Module({
  imports: [UserModule],
  controllers: [WorkspaceController, TeamController],
  providers: [WorkspaceService],
  exports: [WorkspaceService],
})
export class WorkspaceModule {}
