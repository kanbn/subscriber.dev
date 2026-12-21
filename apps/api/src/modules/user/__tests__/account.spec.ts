import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { uuid_ossp } from "@electric-sql/pglite/contrib/uuid_ossp";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import sharp from "sharp";
import { expect, it, vi } from "vitest";

import type { dbClient } from "@subscriber.dev/db/client";
import * as schema from "@subscriber.dev/db/schema";

import {
  avatarKey,
  deleteAvatar,
  putPublicObject,
  storageConfigured,
} from "../../uploads/storage.js";
import { UpdateUserSchema } from "../dto/user.dto.js";
import { UserService } from "../user.service.js";

vi.mock("../../uploads/storage.js", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  deleteAvatar: vi.fn().mockResolvedValue(undefined),
  storageConfigured: vi.fn(() => true),
  putPublicObject: vi.fn().mockResolvedValue("https://example.com/avatar.webp"),
}));

const service = new UserService();

it("accepts profile edits without allowing email changes or unsafe image URLs", () => {
  expect(
    UpdateUserSchema.parse({
      name: "  Alex ",
      image: null,
      email: "other@example.com",
    }),
  ).toEqual({ name: "Alex", image: null });
  for (const input of [
    { name: " " },
    { name: "x".repeat(256) },
    { image: "data:text/plain,test" },
    { image: "not a url" },
    { image: "https://example.com/" + "a".repeat(236) },
  ])
    expect(UpdateUserSchema.safeParse(input).success).toBe(false);
});

it("accepts old terminal payloads and the maximum image length", () => {
  for (const input of [
    { name: "Alex", image: "" },
    { name: "", image: "https://example.com/" + "a".repeat(235) },
  ])
    expect(UpdateUserSchema.parse(input)).toEqual(input);
});

it("limits deletion to a single managed avatar belonging to this user", () => {
  vi.stubEnv("ASSETS_URL", "https://cdn.example.com/root/");
  try {
    const key = "avatars/alice/abc.webp";
    const url = "https://cdn.example.com/root/" + key;
    expect(avatarKey("alice", url)).toBe(key);
    expect(avatarKey("bob", url)).toBeUndefined();
    for (const other of [
      url + "?q",
      url.replace("cdn", "other"),
      url.replace("abc", "../bob/abc"),
      url.replace("avatars", "uploads"),
    ])
      expect(avatarKey("alice", other)).toBeUndefined();
  } finally {
    vi.unstubAllEnvs();
  }
});

it("uploads a resized square WebP and rejects unsupported or oversized files", async () => {
  const picture = await sharp({
    create: { width: 500, height: 300, channels: 3, background: "#efefef" },
  })
    .png()
    .toBuffer();
  const db = {} as dbClient;
  const uploadService = new UserService();
  const profile = {
    publicId: "alice",
    name: "Alex",
    image: "https://example.com/avatar.webp",
  };
  const save = vi
    .spyOn(uploadService, "updateUser")
    .mockResolvedValueOnce(profile);
  await expect(
    uploadService.uploadAvatar(db, "alice", picture, "Alex"),
  ).resolves.toEqual(profile);
  expect(save).toHaveBeenCalledWith(db, "alice", {
    name: "Alex",
    image: profile.image,
  });
  const [upload] = vi.mocked(putPublicObject).mock.calls;
  assert(upload);
  expect(upload[0]).toMatch(/^avatars\/alice\/[a-z0-9]+\.webp$/);
  expect(upload[2]).toBe("image/webp");
  expect(await sharp(upload[1]).metadata()).toMatchObject({
    format: "webp",
    width: 256,
    height: 256,
  });
  await expect(
    service.uploadAvatar(db, "alice", Buffer.from("bad image")),
  ).rejects.toMatchObject({ status: 400 });
  await expect(
    service.uploadAvatar(db, "alice", Buffer.alloc(5 * 1024 * 1024 + 1)),
  ).rejects.toMatchObject({ status: 400 });
  vi.mocked(storageConfigured).mockReturnValueOnce(false);
  await expect(
    service.uploadAvatar(db, "alice", picture),
  ).rejects.toMatchObject({
    status: 503,
  });
  expect(putPublicObject).toHaveBeenCalledOnce();
  save.mockRejectedValueOnce(new Error("save failed"));
  await expect(
    uploadService.uploadAvatar(db, "alice", picture),
  ).rejects.toThrow("save failed");
  expect(deleteAvatar).toHaveBeenCalledWith("alice", profile.image);
});

it("scopes profile changes and app revocation to the signed-in user", async () => {
  const pg = new PGlite({ extensions: { uuid_ossp } });
  try {
    const db = drizzle(pg, { schema });
    await migrate(db, { migrationsFolder: "../../packages/db/migrations" });
    const client = db as unknown as dbClient;
    const [alice, bob] = await db
      .insert(schema.users)
      .values(
        ["alice", "bob"].map((name) => ({
          name,
          email: name + "@example.com",
          emailVerified: true,
          image: "https://example.com/a.jpg",
        })),
      )
      .returning();
    assert(alice);
    assert(bob);
    await service.updateUser(client, alice.publicId, { name: "Ali" });
    expect(await service.getUser(client, alice.id)).toEqual({
      publicId: alice.publicId,
      name: "Ali",
      email: alice.email,
      image: alice.image,
    });
    const replacement =
      "https://example.com/avatars/" + alice.publicId + "/abc.webp";
    await service.updateUser(client, alice.publicId, {
      name: "",
      image: replacement,
    });
    expect(vi.mocked(deleteAvatar)).toHaveBeenCalledWith(
      alice.publicId,
      alice.image,
    );
    await service.updateUser(client, alice.publicId, { image: null });
    expect(deleteAvatar).toHaveBeenCalledWith(alice.publicId, replacement);
    expect((await service.getUser(client, alice.id)).name).toBe("Ali");
    expect((await service.getUser(client, alice.id)).image).toBeNull();
    expect((await service.getUser(client, bob.id)).image).toBe(bob.image);
    const clientId = "sample";
    await db
      .insert(schema.oauthClient)
      .values({ clientId, name: "Sample app", redirectUris: [] });
    const createdAt = new Date("2026-01-01T00:00:00Z");
    for (const user of [alice, bob]) {
      const grant = {
        userId: user.id,
        clientId,
        scopes: ["openid"],
        createdAt,
      };
      await db
        .insert(schema.oauthConsent)
        .values({ ...grant, updatedAt: createdAt });
      const token = { ...grant, expiresAt: new Date("2027-01-01T00:00:00Z") };
      await db
        .insert(schema.oauthRefreshToken)
        .values({ ...token, token: "refresh-" + user.publicId });
      await db
        .insert(schema.oauthAccessToken)
        .values({ ...token, token: "access-" + user.publicId });
    }
    const later = new Date("2026-02-01T00:00:00Z");
    await db.insert(schema.oauthConsent).values({
      userId: alice.id,
      clientId,
      scopes: [],
      createdAt: later,
      updatedAt: later,
    });
    expect(await service.listAgents(client, alice.id)).toEqual([
      { clientId, name: "Sample app", connectedAt: later.toISOString() },
    ]);
    await service.disconnectAgent(client, alice.id, clientId);
    expect(await service.listAgents(client, alice.id)).toHaveLength(0);
    await expect(
      service.disconnectAgent(client, alice.id, clientId),
    ).rejects.toMatchObject({ status: 404 });
    for (const table of [
      schema.oauthConsent,
      schema.oauthAccessToken,
      schema.oauthRefreshToken,
    ]) {
      expect(await db.select({ userId: table.userId }).from(table)).toEqual([
        { userId: bob.id },
      ]);
    }
  } finally {
    await pg.close();
  }
}, 30000);
