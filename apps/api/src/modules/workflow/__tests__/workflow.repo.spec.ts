import { describe, expect, it, vi } from "vitest";

import type { dbClient } from "@subscriber.dev/db/client";
import {
  createWorkflow,
  getWorkflowById,
  getWorkflowByKey,
  replaceWorkflowSteps,
  saveWorkflowDefinition,
  softDeleteWorkflow,
} from "@subscriber.dev/db/repository/workflow.repo";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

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

function makeDeleteChain() {
  const where = vi.fn().mockResolvedValue(undefined);
  return { where };
}

function makeMockDb(
  overrides: Partial<{
    findFirst: () => unknown;
    findMany: () => unknown;
    insertChain: { values: () => unknown };
    updateChain: ReturnType<typeof makeUpdateChain>;
    deleteChain: ReturnType<typeof makeDeleteChain>;
  }> = {},
) {
  const findFirst = overrides.findFirst ?? vi.fn();
  const findMany = overrides.findMany ?? vi.fn();
  const insertChain = overrides.insertChain ?? makeInsertChain([]);
  const updateChain = overrides.updateChain ?? makeUpdateChain([]);
  const deleteChain = overrides.deleteChain ?? makeDeleteChain();

  const db = {
    query: {
      workflows: { findFirst, findMany },
      workflowSteps: { findFirst, findMany },
    },
    insert: vi.fn().mockReturnValue(insertChain),
    update: vi.fn().mockReturnValue(updateChain),
    delete: vi.fn().mockReturnValue(deleteChain),
    transaction: vi.fn(async (cb: (tx: dbClient) => unknown) =>
      cb(db as unknown as dbClient),
    ),
  };

  return db as unknown as dbClient;
}

// ---------------------------------------------------------------------------
// getWorkflowById
// ---------------------------------------------------------------------------

describe("getWorkflowById", () => {
  it("returns the workflow when found", async () => {
    const workflow = { id: 1, key: "user-signup" };
    const db = makeMockDb({ findFirst: vi.fn().mockResolvedValue(workflow) });
    const result = await getWorkflowById(db, 1);
    expect(result).toEqual(workflow);
  });

  it("returns undefined when not found", async () => {
    const db = makeMockDb({ findFirst: vi.fn().mockResolvedValue(undefined) });
    const result = await getWorkflowById(db, 999);
    expect(result).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// getWorkflowByKey
// ---------------------------------------------------------------------------

describe("getWorkflowByKey", () => {
  it("returns the workflow when found", async () => {
    const workflow = { id: 1, key: "user-signup" };
    const db = makeMockDb({ findFirst: vi.fn().mockResolvedValue(workflow) });
    const result = await getWorkflowByKey(db, 10, "user-signup");
    expect(result).toEqual(workflow);
  });

  it("returns undefined when not found", async () => {
    const db = makeMockDb({ findFirst: vi.fn().mockResolvedValue(undefined) });
    const result = await getWorkflowByKey(db, 10, "missing");
    expect(result).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// createWorkflow
// ---------------------------------------------------------------------------

describe("createWorkflow", () => {
  it("defaults the key to the public ID of the inserted workflow", async () => {
    const insertChain = makeInsertChain([{ id: 1 }]);
    await createWorkflow(makeMockDb({ insertChain }), {
      environmentId: 10,
      name: "Untitled workflow",
      status: "draft",
      steps: [],
      createdBy: null,
    });
    const row = insertChain.values.mock.calls[0]?.[0] as {
      publicId: string;
      key: string;
    };
    expect(row.publicId).toBeTruthy();
    expect(row.key).toBe("workflow-" + row.publicId);
  });

  it("creates the workflow then its steps inside a transaction", async () => {
    const workflow = { id: 1, key: "user-signup" };
    const steps = [{ id: 1, stepOrder: 0 }];

    let call = 0;
    const insertChain = {
      values: vi.fn().mockImplementation(() => ({
        returning: vi.fn().mockResolvedValue(call++ === 0 ? [workflow] : steps),
      })),
    };
    const db = makeMockDb({ insertChain });

    const result = await createWorkflow(db, {
      environmentId: 10,
      key: "user-signup",
      name: "Signup sequence",
      steps: [
        { type: "email", delayMs: 0, config: { subject: "hi", body: "hi" } },
      ],
      createdBy: 1,
    });

    expect(db.transaction).toHaveBeenCalledTimes(1);
    expect(insertChain.values).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ key: "user-signup" }),
    );
    expect(result).toEqual({ workflow, steps, triggers: [] });
  });

  it("throws if the workflow insert returns nothing", async () => {
    const insertChain = {
      values: vi
        .fn()
        .mockReturnValue({ returning: vi.fn().mockResolvedValue([]) }),
    };
    const db = makeMockDb({ insertChain });

    await expect(
      createWorkflow(db, {
        environmentId: 10,
        key: "user-signup",
        name: "Signup sequence",
        steps: [],
        createdBy: 1,
      }),
    ).rejects.toThrow("Failed to create workflow");
  });
});

// ---------------------------------------------------------------------------
// replaceWorkflowSteps
// ---------------------------------------------------------------------------

describe("replaceWorkflowSteps", () => {
  it("deletes existing steps then inserts the new ones inside a transaction", async () => {
    const newSteps = [{ id: 2, stepOrder: 0 }];
    const insertChain = makeInsertChain(newSteps);
    const db = makeMockDb({ insertChain });

    const result = await replaceWorkflowSteps(db, 1, [
      { type: "email", delayMs: 0, config: { subject: "a", body: "a" } },
    ]);

    expect(db.transaction).toHaveBeenCalledTimes(1);
    expect(db.delete).toHaveBeenCalled();
    expect(result).toEqual(newSteps);
  });
});

// ---------------------------------------------------------------------------
// saveWorkflowDefinition / softDeleteWorkflow
// ---------------------------------------------------------------------------

describe("saveWorkflowDefinition", () => {
  it.each(["draft", "paused", "active"] as const)(
    "stops before replacing children after a concurrent %s edit",
    async (status) => {
      const updateChain = makeUpdateChain([]);
      const deleteChain = makeDeleteChain();
      const db = makeMockDb({ updateChain, deleteChain });
      const result = await saveWorkflowDefinition(
        db,
        { id: 1, status, draftRevision: 3 },
        { status: "active", updatedBy: 1 },
        [],
        [],
        [],
      );
      expect(result).toBeUndefined();
      expect(updateChain.set).toHaveBeenCalledWith(
        expect.objectContaining({ status: "active", draftRevision: 4 }),
      );
      expect(deleteChain.where).not.toHaveBeenCalled();
    },
  );

  it("propagates a failed step insert to the outer activation transaction", async () => {
    const insertChain = makeInsertChain([]);
    insertChain.returning.mockRejectedValueOnce(new Error("Insert failed"));
    const db = makeMockDb({
      updateChain: makeUpdateChain([{ id: 1, status: "active" }]),
      insertChain,
    });
    const transaction = vi.spyOn(db, "transaction");
    await expect(
      saveWorkflowDefinition(
        db,
        { id: 1, status: "paused", draftRevision: 0 },
        { status: "active", updatedBy: 1 },
        [
          {
            type: "email",
            delayMs: 0,
            config: { subject: "Hello", body: "Hi" },
          },
        ],
        undefined,
        undefined,
      ),
    ).rejects.toThrow("Insert failed");
    expect(transaction).toHaveBeenCalledTimes(2);
  });
});

describe("softDeleteWorkflow", () => {
  it("sets deletedAt/deletedBy and returns the workflow", async () => {
    const deleted = { id: 1, deletedAt: new Date() };
    const db = makeMockDb({ updateChain: makeUpdateChain([deleted]) });

    const result = await softDeleteWorkflow(db, 1, 2);
    expect(result).toEqual(deleted);
  });
});
