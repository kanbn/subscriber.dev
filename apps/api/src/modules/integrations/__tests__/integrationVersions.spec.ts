import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { uuid_ossp } from "@electric-sql/pglite/contrib/uuid_ossp";
import { ConflictException } from "@nestjs/common";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { expect, it, vi } from "vitest";

import type { dbClient } from "@subscriber.dev/db/client";
import * as schema from "@subscriber.dev/db/schema";

import { IntegrationsService } from "../integrations.service.js";

vi.mock("@subscriber.dev/email", () => ({ verifySmtpConnection: vi.fn() }));
vi.mock("node:dns/promises", () => ({
  lookup: vi.fn().mockResolvedValue([{ address: "203.0.113.10", family: 4 }]),
}));

it("only commits one edit for a given integration version", async () => {
  const pg = new PGlite({ extensions: { uuid_ossp } });
  vi.stubEnv(
    "INTEGRATIONS_ENCRYPTION_KEY",
    Buffer.alloc(32).toString("base64"),
  );
  try {
    const db = drizzle(pg, { schema });
    await migrate(db, { migrationsFolder: "../../packages/db/migrations" });
    const [ws] = await db
      .insert(schema.workspaces)
      .values({ name: "Test", slug: "test" })
      .returning();
    assert(ws);
    const [env] = await db
      .insert(schema.environments)
      .values({ workspaceId: ws.id, name: "Test", slug: "test" })
      .returning();
    assert(env);
    const client = db as unknown as dbClient;
    const service = new IntegrationsService();
    const config = {
      host: "smtp.example.com",
      port: 465,
      fromEmail: "hello@example.com",
    };
    const initial = await service.upsert(
      client,
      env.id,
      "smtp",
      { ...config, user: "test", password: "test" },
      null,
      "new",
    );
    const edits = await Promise.allSettled(
      ["one", "two"].map((fromName) =>
        service.upsert(
          client,
          env.id,
          "smtp",
          { ...config, fromName },
          null,
          initial.updatedAt,
        ),
      ),
    );
    expect(edits.filter((e) => e.status === "fulfilled")).toHaveLength(1);
    expect(edits.find((e) => e.status === "rejected")?.reason).toBeInstanceOf(
      ConflictException,
    );
    const latest = await service.get(client, env.id, "smtp");
    expect(latest.updatedAt).not.toBe(initial.updatedAt);
    await expect(
      service.setPrimary(client, env.id, "smtp", initial.updatedAt),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      service.setPrimary(client, env.id, "smtp", latest.updatedAt),
    ).resolves.toMatchObject({ priority: 1 });
    await expect(
      service.delete(client, env.id, "smtp", initial.updatedAt),
    ).rejects.toBeInstanceOf(ConflictException);
    await service.delete(client, env.id, "smtp", latest.updatedAt);
    await expect(
      service.upsert(client, env.id, "smtp", config, null, latest.updatedAt),
    ).rejects.toBeInstanceOf(ConflictException);
  } finally {
    vi.unstubAllEnvs();
    await pg.close();
  }
}, 30000);
