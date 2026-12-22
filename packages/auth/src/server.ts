import type { dbClient } from "@subscriber.dev/db/client";
import * as userRepo from "@subscriber.dev/db/repository/user.repo";

import { initAuth } from "./auth.js";

export {
  authIssuer,
  initAuth,
  mcpResourceUrls,
  verifyMcpAccessToken,
} from "./auth.js";
export { posthog } from "./posthog.js";

const instances = new WeakMap<dbClient, ReturnType<typeof initAuth>>();

export function getServerAuth(db: dbClient) {
  const cached = instances.get(db);
  if (cached) return cached;

  // Better Auth shares its initialization promise across all requests. Drop
  // a rejected instance so the next request can retry after Postgres recovers.
  const auth = initAuth(db);
  instances.set(db, auth);
  void auth.$context.catch(() => instances.delete(db));
  return auth;
}

export async function checkAuthHealth(db: dbClient) {
  // An anonymous session check exercises auth initialization but skips the DB.
  await getServerAuth(db).api.getSession({ headers: new Headers() });
  await userRepo.checkSessionTable(db);
}
