import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { uuid_ossp } from "@electric-sql/pglite/contrib/uuid_ossp";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { expect, it, vi } from "vitest";

import type { dbClient } from "@subscriber.dev/db/client";
import * as repo from "@subscriber.dev/db/repository/importJob.repo";
import * as subscribers from "@subscriber.dev/db/repository/subscriber.repo";
import * as schema from "@subscriber.dev/db/schema";

import { validateFile } from "../imports.processor.js";
import { privateStorage } from "../storage.js";

it("requires a separate bucket and signs only the reserved size", async () => {
  try {
    vi.stubEnv("S3_ENDPOINT", "https://s3.example.org");
    vi.stubEnv("S3_ACCESS_KEY_ID", "test");
    vi.stubEnv("S3_SECRET_ACCESS_KEY", "test");
    vi.stubEnv("ASSETS_BUCKET", "public");
    vi.stubEnv("IMPORTS_BUCKET", "public");
    expect(() => privateStorage()).toThrow();
    vi.stubEnv("IMPORTS_BUCKET", "private");
    const url = new URL(await privateStorage().sign("abc", 512));
    expect(url.pathname).toBe("/private/subscriber-imports/abc.csv");
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toContain(
      "content-length",
    );
    expect(url.searchParams.get("X-Amz-Expires")).toBe("900");
  } finally {
    vi.unstubAllEnvs();
  }
});

it("checks the whole file, recovers committed batches, honours cancellation and purges staged data", async () => {
  const pg = new PGlite({ extensions: { uuid_ossp } });
  try {
    const client = drizzle(pg, { schema });
    await migrate(client, { migrationsFolder: "../../packages/db/migrations" });
    const db = client as unknown as dbClient;
    const [ws] = await db
      .insert(schema.workspaces)
      .values({ name: "Example", slug: "example" })
      .returning();
    assert(ws);
    const [env] = await db
      .insert(schema.environments)
      .values({ workspaceId: ws.id, name: "Main", slug: "main" })
      .returning();
    assert(env);
    const [user] = await db
      .insert(schema.users)
      .values({ email: "tester@example.com", emailVerified: true })
      .returning();
    assert(user);
    const reserve = () =>
      repo.reserve(db, {
        filename: "contacts.csv",
        size: 1000,
        fields: ["email", "name", "subscribed"],
        environmentId: env.id,
        createdBy: user.id,
      });
    const [upload] = await reserve();
    assert(upload);
    expect(await reserve()).toHaveLength(0);
    expect(await repo.find(db, upload.publicId, env.id + 1)).toBeUndefined();
    const checking = await repo.transition(db, upload, "checking");
    assert(checking);
    const csv =
      'email,name,status\r\n\r\nfirst@example.com,"A\r\nB",yes\r\n' +
      Array.from(
        { length: 501 },
        (_, i) => i + "@example.com,Jan," + (i % 2 ? "no" : "yes"),
      ).join("\r\n") +
      "\r\nFIRST@example.com,F,no\r\ninvalid,Jo,no\r\nlast@example.com,Jo,";
    const stream = () => new Blob([csv]).stream();
    const stale = await repo.resetCheck(db, checking);
    assert(stale);
    const claimed = await repo.resetCheck(db, stale);
    assert(claimed);
    expect(
      await repo.stage(db, stale, [
        { line: 502, data: { email: "late@example.com" }, error: null },
      ]),
    ).toBe(false);
    await repo.finishCheck(db, stale);
    expect(await repo.transition(db, stale, "failed")).toBeUndefined();
    expect((await repo.find(db, checking.publicId))?.status).toBe("checking");
    await validateFile(db, claimed, stream());
    const ready = await repo.find(db, upload.publicId);
    assert(ready);
    expect(ready).toMatchObject({
      status: "ready",
      total: 505,
      created: 501,
      invalid: 4,
      optedIn: 251,
      optOuts: 250,
    });
    expect((await repo.errors(db, ready, 0)).map((r) => r.line)).toEqual([
      3, 506, 507, 508,
    ]);
    expect(await db.select().from(schema.subscribers)).toHaveLength(0);
    expect(await repo.transition(db, ready, "importing")).toBeUndefined();
    const running = await repo.transition(db, ready, "importing", null, true);
    assert(running);
    expect(await repo.transition(db, ready, "importing")).toBeUndefined();
    expect((await repo.applyNext(db, running))?.done).toBe(false);
    expect((await repo.find(db, upload.publicId))?.processed).toBe(500);
    expect((await repo.applyNext(db, running))?.done).toBe(true);
    expect(await repo.applyNext(db, running)).toBeUndefined();
    expect(await db.select().from(schema.subscribers)).toHaveLength(501);
    expect(await db.select().from(schema.subscriberPreferences)).toHaveLength(
      501,
    );
    const match = await subscribers.getSubscriberByEmail(
      db,
      env.id,
      "1@EXAMPLE.COM",
    );
    assert(match);
    expect((await subscribers.getLatestPreferences(db, match.id))?.email).toBe(
      false,
    );
    await expect(
      db
        .insert(schema.subscribers)
        .values({ environmentId: env.id, email: "1@EXAMPLE.COM" }),
    ).rejects.toThrow();
    const [second] = await reserve();
    assert(second);
    const again = await repo.transition(db, second, "checking");
    assert(again);
    const current = await repo.resetCheck(db, again);
    assert(current);
    await validateFile(db, current, stream());
    const recheck = await repo.find(db, second.publicId);
    assert(recheck);
    expect(recheck.created).toBe(0);
    const retry = await repo.transition(db, recheck, "importing");
    assert(retry);
    await subscribers.updateSubscriber(db, match.id, {
      name: "Corrected",
      updatedBy: user.id,
    });
    expect(await repo.applyNext(db, retry)).toBeUndefined();
    expect((await repo.find(db, retry.publicId))?.status).toBe("failed");
    expect(
      (await subscribers.getSubscriberByEmail(db, env.id, "1@example.com"))
        ?.name,
    ).toBe("Corrected");
    const [other] = await reserve();
    assert(other);
    const cancelled = await repo.transition(db, other, "cancelled");
    expect(cancelled?.status).toBe("cancelled");
    expect(await repo.transition(db, other, "checking")).toBeUndefined();
    expect(await repo.applyNext(db, retry)).toBeUndefined();
    await db.update(schema.subscriberImports).set({ expiresAt: new Date(0) });
    const expired = await repo.maintenance(db);
    expect(expired).toHaveLength(3);
    for (const job of expired) await repo.clean(db, job);
    expect(await db.select().from(schema.subscriberImportRows)).toHaveLength(0);
    expect(await repo.history(db, env.id)).toHaveLength(3);
    expect(await repo.maintenance(db)).toHaveLength(0);
    await db.delete(schema.workspaces);
    await db.update(schema.importObjectCleanup).set({ retryAt: new Date(0) });
    const due = await repo.claimObjects(db);
    expect(due).toHaveLength(3);
    expect(await repo.claimObjects(db)).toHaveLength(0);
    await repo.removed(db, upload.publicId);
    expect(await db.select().from(schema.importObjectCleanup)).toHaveLength(2);
  } finally {
    await pg.close();
  }
}, 30000);
