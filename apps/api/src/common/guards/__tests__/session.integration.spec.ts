import { PGlite } from "@electric-sql/pglite";
import { uuid_ossp } from "@electric-sql/pglite/contrib/uuid_ossp";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { expect, it, vi } from "vitest";

import type { dbClient } from "@subscriber.dev/db/client";
import { checkAuthHealth, getServerAuth } from "@subscriber.dev/auth/server";
import * as schema from "@subscriber.dev/db/schema";

it("retries the session health check after Postgres recovers during auth startup", async () => {
  const pg = new PGlite({ extensions: { uuid_ossp } });
  const db = drizzle(pg, { schema });
  const client = db as unknown as dbClient;
  const base = "https://example.com";
  const request = () => new Request(base + "/api/auth/get-session");
  try {
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", base);
    vi.stubEnv(
      "BETTER_AUTH_SECRET",
      "a-test-only-secret-for-the-auth-startup-test",
    );
    vi.stubEnv("MCP_URL", base + "/mcp");
    await migrate(db, { migrationsFolder: "../../packages/db/migrations" });

    const outage = vi
      .spyOn(pg, "query")
      .mockRejectedValue(new Error("ECONNREFUSED"));
    const first = getServerAuth(client);
    expect(getServerAuth(client)).toBe(first);
    await expect(checkAuthHealth(client)).rejects.toThrow();
    expect(outage).toHaveBeenCalled();
    outage.mockRestore();

    const recovered = getServerAuth(client);
    expect(recovered).not.toBe(first);
    await checkAuthHealth(client);
    const response = await recovered.handler(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toBeNull();
    const laterOutage = vi
      .spyOn(pg, "query")
      .mockRejectedValue(new Error("ECONNREFUSED"));
    await expect(checkAuthHealth(client)).rejects.toThrow();
    laterOutage.mockRestore();
    await checkAuthHealth(client);
    expect(getServerAuth(client)).toBe(recovered);
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await pg.close();
  }
}, 30000);
