import { describe, expect, it, vi } from "vitest";

import type { dbClient } from "@subscriber.dev/db/client";
import {
  getBroadcastBounceBreakdown,
  getBroadcastById,
  getBroadcastStepCounts,
  getEnvironmentBroadcastByPublicId,
  transitionBroadcastStatus,
} from "@subscriber.dev/db/repository/workflowBroadcast.repo";

function makeInsertChain(value: unknown) {
  const returning = vi.fn().mockResolvedValue(value);
  const values = vi.fn().mockReturnValue({ returning });
  return { values, returning };
}

function makeUpdateChain(value: unknown) {
  const returning = vi.fn().mockResolvedValue(value);
  const where = vi.fn().mockReturnValue({ returning });
  const set = vi.fn().mockReturnValue({ where });
  return { set, where, returning };
}

function makeMockDb(
  overrides: Partial<{
    findFirst: () => unknown;
    findMany: () => unknown;
    insertChain: { values: () => unknown };
    updateChain: ReturnType<typeof makeUpdateChain>;
    groupByResult: () => unknown;
  }> = {},
) {
  const findFirst = overrides.findFirst ?? vi.fn();
  const findMany = overrides.findMany ?? vi.fn();
  const insertChain = overrides.insertChain ?? makeInsertChain([]);
  const updateChain = overrides.updateChain ?? makeUpdateChain([]);
  const groupByResult =
    overrides.groupByResult ?? vi.fn().mockResolvedValue([]);

  const groupBy = vi.fn().mockImplementation(() => groupByResult());
  const selectWhere = vi.fn().mockReturnValue({ groupBy });
  const innerJoin = vi.fn().mockReturnValue({ where: selectWhere });
  const from = vi.fn().mockReturnValue({ innerJoin });

  const db = {
    transaction: (work: (tx: dbClient) => unknown) =>
      work(db as unknown as dbClient),
    query: { workflowBroadcasts: { findFirst, findMany } },
    insert: vi.fn().mockReturnValue(insertChain),
    update: vi.fn().mockReturnValue(updateChain),
    select: vi.fn().mockReturnValue({ from }),
  };

  return db as unknown as dbClient;
}

describe("getBroadcastById", () => {
  it("returns the broadcast when found", async () => {
    const row = { id: 1, status: "pending" };
    const db = makeMockDb({ findFirst: vi.fn().mockResolvedValue(row) });

    const result = await getBroadcastById(db, 1);
    expect(result).toEqual(row);
  });

  it("returns undefined when not found", async () => {
    const db = makeMockDb({ findFirst: vi.fn().mockResolvedValue(undefined) });

    const result = await getBroadcastById(db, 999);
    expect(result).toBeUndefined();
  });
});

describe("getEnvironmentBroadcastByPublicId", () => {
  it("returns the broadcast scoped to the workflow", async () => {
    const row = { id: 1, workflowId: 5, publicId: "bc_abc" };
    const db = makeMockDb({ findFirst: vi.fn().mockResolvedValue(row) });

    const result = await getEnvironmentBroadcastByPublicId(db, 5, "bc_abc");
    expect(result).toEqual(row);
  });

  it("returns undefined when not found", async () => {
    const db = makeMockDb({ findFirst: vi.fn().mockResolvedValue(undefined) });

    const result = await getEnvironmentBroadcastByPublicId(db, 5, "bc_missing");
    expect(result).toBeUndefined();
  });
});

describe("getBroadcastStepCounts", () => {
  it("returns zero counts when the broadcast has no run-steps yet", async () => {
    const db = makeMockDb({ groupByResult: vi.fn().mockResolvedValue([]) });

    const result = await getBroadcastStepCounts(db, 1);

    expect(result).toEqual({
      pending: 0,
      sent: 0,
      skipped: 0,
      failed: 0,
      cancelled: 0,
      bounced: 0,
    });
  });

  it("maps grouped counts per status", async () => {
    const db = makeMockDb({
      groupByResult: vi.fn().mockResolvedValue([
        { status: "sent", count: 8 },
        { status: "failed", count: 1 },
        { status: "pending", count: 3 },
      ]),
    });

    const result = await getBroadcastStepCounts(db, 1);

    expect(result).toEqual({
      pending: 3,
      sent: 8,
      skipped: 0,
      failed: 1,
      cancelled: 0,
      bounced: 0,
    });
  });
});

describe("getBroadcastBounceBreakdown", () => {
  it("returns zero counts when there are no bounces", async () => {
    const db = makeMockDb({ groupByResult: vi.fn().mockResolvedValue([]) });

    const result = await getBroadcastBounceBreakdown(db, 1);

    expect(result).toEqual({ hard: 0, soft: 0 });
  });

  it("maps grouped counts per bounce type", async () => {
    const db = makeMockDb({
      groupByResult: vi.fn().mockResolvedValue([
        { bounceType: "hard", count: 2 },
        { bounceType: "soft", count: 4 },
      ]),
    });

    const result = await getBroadcastBounceBreakdown(db, 1);

    expect(result).toEqual({ hard: 2, soft: 4 });
  });

  it("ignores rows with a null bounceType", async () => {
    const db = makeMockDb({
      groupByResult: vi
        .fn()
        .mockResolvedValue([{ bounceType: null, count: 1 }]),
    });

    const result = await getBroadcastBounceBreakdown(db, 1);

    expect(result).toEqual({ hard: 0, soft: 0 });
  });
});

describe("transitionBroadcastStatus", () => {
  it("returns undefined when the broadcast wasn't in an allowed status", async () => {
    const updateChain = makeUpdateChain([]);
    const db = makeMockDb({ updateChain });

    const result = await transitionBroadcastStatus(
      db,
      1,
      ["pending", "queued"],
      "paused",
    );

    expect(result).toBeUndefined();
    expect(updateChain.set).toHaveBeenCalledWith({ status: "paused" });
  });
});
