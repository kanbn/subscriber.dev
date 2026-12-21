import { ForbiddenException } from "@nestjs/common";

import type { dbClient } from "@subscriber.dev/db/client";
import { isAdmin } from "@subscriber.dev/db/repository/team.repo";

export async function requireAdmin(
  db: dbClient,
  workspaceId: number,
  userId: number,
) {
  if (!(await isAdmin(db, workspaceId, userId)))
    throw new ForbiddenException(
      "Only workspace admins can perform this action.",
    );
}
