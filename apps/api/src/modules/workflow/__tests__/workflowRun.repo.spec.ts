import { drizzle } from "drizzle-orm/node-postgres";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it, vi } from "vitest";

import type { dbClient } from "@subscriber.dev/db/client";
import {
  cancelPendingForSubscriber,
  completeRunIfAllStepsTerminal,
  createRunWithSteps,
  getRunStepByProviderMessageId,
  getWorkflowBounceBreakdown,
  getWorkflowStepCounts,
  listRunsForEnvironment,
  listRunsForWorkflow,
  updateRunStepStatus,
} from "@subscriber.dev/db/repository/workflowRun.repo";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeUpdateChain(value: unknown) {
  const returning = vi.fn().mockResolvedValue(value);
  const where = vi.fn().mockReturnValue({ returning });
  const set = vi.fn().mockReturnValue({ where });
  return { set, where, returning };
}

function makeMockDb(
  overrides: Partial<{
    findMany: () => unknown;
    insertChain: { values: () => unknown };
    updateChain: ReturnType<typeof makeUpdateChain>;
    groupByResult: () => unknown;
  }> = {},
) {
  const findMany = overrides.findMany ?? vi.fn();
  const insertChain = overrides.insertChain ?? {
    values: vi
      .fn()
      .mockReturnValue({ returning: vi.fn().mockResolvedValue([]) }),
  };
  const updateChain = overrides.updateChain ?? makeUpdateChain([]);
  const groupByResult =
    overrides.groupByResult ?? vi.fn().mockResolvedValue([]);

  const groupBy = vi.fn().mockImplementation(() => groupByResult());
  const selectWhere = vi.fn().mockReturnValue({ groupBy });
  const innerJoin = vi.fn().mockReturnValue({ where: selectWhere });
  const from = vi.fn().mockReturnValue({ innerJoin, where: selectWhere });

  const db = {
    query: {
      workflowRuns: { findFirst: vi.fn(), findMany },
      workflowRunSteps: { findFirst: vi.fn(), findMany },
    },
    insert: vi.fn().mockReturnValue(insertChain),
    update: vi.fn().mockReturnValue(updateChain),
    select: vi.fn().mockReturnValue({ from }),
    transaction: vi.fn(async (cb: (tx: dbClient) => unknown) =>
      cb(db as unknown as dbClient),
    ),
  };

  return db as unknown as dbClient;
}

// ---------------------------------------------------------------------------
// createRunWithSteps
// ---------------------------------------------------------------------------

describe("createRunWithSteps", () => {
  it("creates the run then its run-steps inside a transaction", async () => {
    const run = { id: 5, publicId: "run_abc" };
    const runSteps = [{ id: 10, stepOrder: 0 }];

    let call = 0;
    const insertChain = {
      values: vi.fn().mockImplementation(() => ({
        returning: vi.fn().mockResolvedValue(call++ === 0 ? [run] : runSteps),
      })),
    };
    const db = makeMockDb({ insertChain });

    const result = await createRunWithSteps(db, {
      workflowId: 1,
      environmentId: 10,
      subscriberId: 100,
      payload: null,
      createdBy: 1,
      steps: [
        {
          stepId: 1,
          stepOrder: 0,
          type: "email",
          configSnapshot: { subject: "a", body: "a" },
          scheduledAt: new Date(),
        },
      ],
    });

    expect(db.transaction).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ run, runSteps });
  });

  it("throws if the run insert returns nothing", async () => {
    const insertChain = {
      values: vi
        .fn()
        .mockReturnValue({ returning: vi.fn().mockResolvedValue([]) }),
    };
    const db = makeMockDb({ insertChain });

    await expect(
      createRunWithSteps(db, {
        workflowId: 1,
        environmentId: 10,
        subscriberId: 100,
        payload: null,
        createdBy: 1,
        steps: [],
      }),
    ).rejects.toThrow("Failed to create workflow run");
  });
});

// ---------------------------------------------------------------------------
// updateRunStepStatus
// ---------------------------------------------------------------------------

describe("updateRunStepStatus", () => {
  it("marks a run-step as sent and stamps sentAt", async () => {
    const updateChain = makeUpdateChain([]);
    const db = makeMockDb({ updateChain });
    await updateRunStepStatus(db, 1, "sent");
    expect(updateChain.set).toHaveBeenCalledWith(
      expect.objectContaining({ status: "sent", sentAt: expect.any(Date) }),
    );
  });

  it("marks a run-step as skipped with a reason", async () => {
    const updateChain = makeUpdateChain([]);
    const db = makeMockDb({ updateChain });
    await updateRunStepStatus(db, 1, "skipped", "opted out");
    expect(updateChain.set).toHaveBeenCalledWith(
      expect.objectContaining({ status: "skipped", errorMessage: "opted out" }),
    );
  });

  it("marks a run-step as failed with an error message", async () => {
    const updateChain = makeUpdateChain([]);
    const db = makeMockDb({ updateChain });
    await updateRunStepStatus(db, 1, "failed", "SMTP error");
    expect(updateChain.set).toHaveBeenCalledWith(
      expect.objectContaining({ status: "failed", errorMessage: "SMTP error" }),
    );
  });

  it("does not stamp sentAt for non-sent statuses", async () => {
    const updateChain = makeUpdateChain([]);
    const db = makeMockDb({ updateChain });
    await updateRunStepStatus(db, 1, "failed", "SMTP error");
    expect(updateChain.set).toHaveBeenCalledWith(
      expect.objectContaining({ sentAt: undefined }),
    );
  });
});

// ---------------------------------------------------------------------------
// cancelPendingForSubscriber
// ---------------------------------------------------------------------------

describe("cancelPendingForSubscriber", () => {
  it("keeps receipt recovery jobs even when cancellation races a claim", async () => {
    const updateChain = makeUpdateChain([]);
    updateChain.returning
      .mockResolvedValueOnce([
        { runId: 10, deliveryToken: "owner", bullJobId: "accepted" },
        { runId: 10, deliveryToken: null, bullJobId: "pending" },
      ])
      .mockResolvedValueOnce([{ id: 10 }]);
    const db = makeMockDb({ updateChain });
    await expect(
      cancelPendingForSubscriber(db, 100, "opted out"),
    ).resolves.toEqual({ count: 1, jobIds: ["pending"] });
    expect(updateChain.set).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "cancelled",
        errorMessage: "opted out",
      }),
    );
    expect(updateChain.set).toHaveBeenCalledTimes(2);
  });
  it("does not cancel runs when no pending steps were found", async () => {
    const updateChain = makeUpdateChain([]);
    const db = makeMockDb({ updateChain });
    await expect(
      cancelPendingForSubscriber(db, 100, "opted out"),
    ).resolves.toEqual({ count: 0, jobIds: [] });
    expect(updateChain.set).toHaveBeenCalledOnce();
  });
});

// ---------------------------------------------------------------------------
// completeRunIfAllStepsTerminal
// ---------------------------------------------------------------------------

describe("completeRunIfAllStepsTerminal", () => {
  it("marks the run completed when every step is terminal", async () => {
    const updateChain = makeUpdateChain([]);
    const db = makeMockDb({
      findMany: vi
        .fn()
        .mockResolvedValue([{ status: "sent" }, { status: "skipped" }]),
      updateChain,
    });

    await completeRunIfAllStepsTerminal(db, 5);
    expect(updateChain.set).toHaveBeenCalledWith(
      expect.objectContaining({ status: "completed" }),
    );
  });

  it("closes the run with the given final status", async () => {
    const updateChain = makeUpdateChain([]);
    const db = makeMockDb({
      findMany: vi.fn().mockResolvedValue([{ status: "cancelled" }]),
      updateChain,
    });

    await completeRunIfAllStepsTerminal(db, 5, "cancelled");
    expect(updateChain.set).toHaveBeenCalledWith(
      expect.objectContaining({ status: "cancelled" }),
    );
  });

  it("leaves the run alone when a step is still pending", async () => {
    const updateChain = makeUpdateChain([]);
    const db = makeMockDb({
      findMany: vi
        .fn()
        .mockResolvedValue([{ status: "sent" }, { status: "pending" }]),
      updateChain,
    });

    await completeRunIfAllStepsTerminal(db, 5);
    expect(db.update).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// getRunStepByProviderMessageId
// ---------------------------------------------------------------------------

describe("getRunStepByProviderMessageId", () => {
  it("returns the matching run step", async () => {
    const runStep = { id: 4, providerMessageId: "<abc@mail.kan.bn>" };
    const findFirst = vi.fn().mockResolvedValue(runStep);
    const where = vi.fn();
    const db = {
      query: { workflowRunSteps: { findFirst } },
      select: () => ({ from: () => ({ where }) }),
    } as unknown as dbClient;

    const result = await getRunStepByProviderMessageId(
      db,
      5,
      "<abc@mail.kan.bn>",
    );

    expect(result).toEqual(runStep);
  });

  it("returns undefined when nothing matches", async () => {
    const findFirst = vi.fn().mockResolvedValue(undefined);
    const where = vi.fn();
    const db = {
      query: { workflowRunSteps: { findFirst } },
      select: () => ({ from: () => ({ where }) }),
    } as unknown as dbClient;

    const result = await getRunStepByProviderMessageId(db, 5, "<missing>");

    expect(result).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// getWorkflowStepCounts
// ---------------------------------------------------------------------------

describe("getWorkflowStepCounts", () => {
  it("returns zero counts when the workflow has no run-steps yet", async () => {
    const db = makeMockDb({ groupByResult: vi.fn().mockResolvedValue([]) });

    const result = await getWorkflowStepCounts(db, 1);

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
        { status: "sent", count: 12 },
        { status: "failed", count: 2 },
        { status: "bounced", count: 1 },
      ]),
    });

    const result = await getWorkflowStepCounts(db, 1);

    expect(result).toEqual({
      pending: 0,
      sent: 12,
      skipped: 0,
      failed: 2,
      cancelled: 0,
      bounced: 1,
    });
  });
});

// ---------------------------------------------------------------------------
// getWorkflowBounceBreakdown
// ---------------------------------------------------------------------------

describe("getWorkflowBounceBreakdown", () => {
  it("returns zero counts when there are no bounces", async () => {
    const db = makeMockDb({ groupByResult: vi.fn().mockResolvedValue([]) });

    const result = await getWorkflowBounceBreakdown(db, 1);

    expect(result).toEqual({ hard: 0, soft: 0 });
  });

  it("maps grouped counts per bounce type", async () => {
    const db = makeMockDb({
      groupByResult: vi.fn().mockResolvedValue([
        { bounceType: "hard", count: 3 },
        { bounceType: "soft", count: 1 },
      ]),
    });

    const result = await getWorkflowBounceBreakdown(db, 1);

    expect(result).toEqual({ hard: 3, soft: 1 });
  });

  it("ignores rows with a null bounceType", async () => {
    const db = makeMockDb({
      groupByResult: vi
        .fn()
        .mockResolvedValue([{ bounceType: null, count: 1 }]),
    });

    const result = await getWorkflowBounceBreakdown(db, 1);

    expect(result).toEqual({ hard: 0, soft: 0 });
  });
});

// ---------------------------------------------------------------------------
// listRunsForWorkflow
// ---------------------------------------------------------------------------

describe("listRunsForWorkflow", () => {
  it("includes the subscriber and steps relations", async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const db = makeMockDb({ findMany });

    const builder = drizzle.mock();
    db.select = builder.select.bind(builder);
    await listRunsForWorkflow(db, 1, { limit: 20, offset: 5 });

    const [opts] = findMany.mock.calls[0];
    const page = new PgDialect().sqlToQuery(opts.where);
    expect(page.sql).toContain('in (select "id" from "workflow_runs"');
    expect(page.params).toEqual([1, 20, 5]);
    expect(opts.offset).toBeUndefined();
    expect(opts).toHaveProperty("with", {
      steps: {
        orderBy: [expect.anything()],
        with: { sentEmail: { columns: { runStepId: true } } },
      },
      subscriber: true,
    });
  });
});

// ---------------------------------------------------------------------------
// listRunsForEnvironment
// ---------------------------------------------------------------------------

describe("listRunsForEnvironment", () => {
  it("includes the subscriber, steps, and workflow relations", async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const db = makeMockDb({ findMany });

    const builder = drizzle.mock();
    db.select = builder.select.bind(builder);
    await listRunsForEnvironment(db, 1, { limit: 20, offset: 5 });

    const [opts] = findMany.mock.calls[0];
    const page = new PgDialect().sqlToQuery(opts.where);
    expect(page.sql).toContain('in (select "id" from "workflow_runs"');
    expect(page.params).toEqual([1, 20, 5]);
    expect(opts.offset).toBeUndefined();
    expect(opts).toHaveProperty("with", {
      steps: {
        orderBy: [expect.anything()],
        with: { sentEmail: { columns: { runStepId: true } } },
      },
      subscriber: true,
      workflow: true,
      broadcast: { columns: { publicId: true, deletedAt: true } },
    });
  });
});
