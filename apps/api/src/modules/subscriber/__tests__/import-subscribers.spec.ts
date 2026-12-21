import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { uuid_ossp } from "@electric-sql/pglite/contrib/uuid_ossp";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { expect, it } from "vitest";

import type { dbClient } from "@subscriber.dev/db/client";
import { importSubscribers } from "@subscriber.dev/db/repository/subscriberImport.repo";
import * as schema from "@subscriber.dev/db/schema";

it("checks identities and commits subscriber batches atomically", async () => {
  const pg = new PGlite({ extensions: { uuid_ossp } });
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
      .values({ workspaceId: ws.id, name: "Main", slug: "main" })
      .returning();
    assert(env);
    const [user] = await db
      .insert(schema.users)
      .values({ email: "tester@example.com", emailVerified: true })
      .returning();
    assert(user);
    const run = (
      rows: Parameters<typeof importSubscribers>[3],
      expected?: (string | null)[],
    ) =>
      importSubscribers(
        db as unknown as dbClient,
        env.id,
        user.id,
        rows,
        expected,
      );
    const rows = Array.from({ length: 500 }, (_, i) => ({
      externalId: String(i),
      email: "Jo" + i + "@example.com",
      optOut: i === 0,
    }));
    const preview = await run(rows);
    expect(preview.applied).toBe(false);
    expect(await db.select().from(schema.subscribers)).toHaveLength(0);
    const commit = await run(
      rows,
      preview.matches.map((m) => m.publicId),
    );
    expect(commit.applied).toBe(true);
    const edit = [
      { email: "jo0@example.com", name: "Pat" },
      { externalId: "1", optOut: true },
    ];
    const matches = (await run(edit)).matches.map((m) => m.publicId);
    expect(matches.every(Boolean)).toBe(true);
    expect(
      (await run([{ email: "jo0@example.com", externalId: "unknown" }]))
        .matches[0]?.error,
    ).toBeTruthy();
    expect(
      (await run([{ email: "different@example.com", externalId: "1" }]))
        .matches[0]?.error,
    ).toBeTruthy();
    expect(
      (await run([{ email: "jo0@example.com" }, { externalId: "0" }]))
        .matches[1]?.error,
    ).toBeTruthy();
    expect((await run(edit, [null, null])).applied).toBe(false);
    // Force a preference insert failure after updating contacts.
    await pg.exec(
      "ALTER TABLE subscriber_preferences ADD CONSTRAINT fail_new CHECK (version = 1)",
    );
    await expect(run(edit, matches)).rejects.toThrow();
    expect(
      (
        await db.query.subscribers.findFirst({
          where: (s, { eq }) => eq(s.externalId, "0"),
        })
      )?.name,
    ).toBeNull();
    await pg.exec(
      "ALTER TABLE subscriber_preferences DROP CONSTRAINT fail_new",
    );
    expect((await run(edit, matches)).applied).toBe(true);
    expect((await run(edit, matches)).applied).toBe(true);
    const people = await db.select().from(schema.subscribers);
    expect(people).toHaveLength(500);
    expect(people.find((s) => s.externalId === "0")).toMatchObject({
      name: "Pat",
      email: "Jo0@example.com",
    });
    const preferences = await db.select().from(schema.subscriberPreferences);
    expect(preferences).toHaveLength(501);
    expect(preferences.filter((p) => !p.email)).toHaveLength(2);
  } finally {
    await pg.close();
  }
}, 30000);
