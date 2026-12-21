// Private operator entry point. Never import from the API or ship in the customer CLI.
import { z } from "zod";

import { createDrizzleClient } from "@subscriber.dev/db/client";
import * as managed from "@subscriber.dev/db/repository/managedSending.repo";

import { domainSchema, managedClient } from "./modules/managed/managedSes.js";

async function main() {
  const [action, workspace, envOrLimit, domain, allowance] =
    process.argv.slice(2);
  const actor = process.env.MANAGED_OPERATOR?.trim();
  if (!process.env.POSTGRES_URL || !actor || !workspace)
    throw new Error(
      "Use an operator session with POSTGRES_URL, MANAGED_OPERATOR and a workspace public ID.",
    );
  const limit = z.coerce.number().int().positive().max(10000000);
  const id = z.string().regex(/^[a-z0-9]{12}$/);
  const db = createDrizzleClient();
  try {
    const run = (input: Parameters<typeof managed.operate>[3]) =>
      managed.operate(db, id.parse(workspace), actor, input);
    switch (action) {
      case "enable":
        managedClient();
        return await run({
          action,
          environment: id.parse(envOrLimit),
          domain: domainSchema.parse(domain),
          limit: limit.parse(allowance),
        });
      case "release":
        return await run({ action, environment: id.parse(envOrLimit) });
      case "set-limit":
        return await run({ action, limit: limit.parse(envOrLimit) });
      case "suspend":
      case "resume":
      case "usage":
        return await run({ action });
      default:
        throw new Error(
          "Expected enable, usage, set-limit, suspend, resume or release.",
        );
    }
  } finally {
    await db.$client.end();
  }
}
main()
  .then((result) => console.log(JSON.stringify(result)))
  .catch((error: unknown) => {
    console.error(
      error instanceof Error && !error.cause
        ? error.message
        : "Could not update the managed sending plan. Check workspace, grant and domain uniqueness.",
    );
    process.exitCode = 1;
  });
