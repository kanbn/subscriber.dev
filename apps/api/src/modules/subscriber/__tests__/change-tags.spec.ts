import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { uuid_ossp } from "@electric-sql/pglite/contrib/uuid_ossp";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { expect, it } from "vitest";

import type { dbClient } from "@subscriber.dev/db/client";
import { changeTags } from "@subscriber.dev/db/repository/subscriberTag.repo";
import * as schema from "@subscriber.dev/db/schema";

import { ChangeTagsDto } from "../dto/tag.dto.js";

it("applies tag edits atomically and records only actual removals", async () => {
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
    const [person] = await db
      .insert(schema.subscribers)
      .values({
        environmentId: env.id,
        publicId: "tags",
        email: "jo@example.com",
      })
      .returning();
    assert(person);
    const apply = (add: string[], remove: string[]) =>
      changeTags(db as unknown as dbClient, person.id, env.id, null, {
        add,
        remove,
      });
    const current = async () =>
      (await db.select().from(schema.subscriberTags))
        .map((row) => row.tag)
        .sort();
    await apply(["keep", ".."], []);
    await expect(apply(["x".repeat(101)], [".."])).rejects.toThrow();
    expect(await current()).toEqual(["..", "keep"]);
    for (let n = 0; n < 2; n++) await apply(["trial/1"], ["..", "missing"]);
    expect(await current()).toEqual(["keep", "trial/1"]);
    expect(
      await db
        .select({ tag: schema.removedSubscriberTags.tag })
        .from(schema.removedSubscriberTags),
    ).toEqual([{ tag: ".." }]);
    expect(
      ChangeTagsDto.schema.safeParse({ add: ["x"], remove: ["x"] }).success,
    ).toBe(false);
  } finally {
    await pg.close();
  }
}, 30000);
