import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import type { dbClient } from "@subscriber.dev/db/client";
import * as environmentIntegrationsRepo from "@subscriber.dev/db/repository/environmentIntegrations.repo";
import * as subscriberRepo from "@subscriber.dev/db/repository/subscriber.repo";
import * as workflowRepo from "@subscriber.dev/db/repository/workflow.repo";
import * as workflowBroadcastRepo from "@subscriber.dev/db/repository/workflowBroadcast.repo";
import * as workflowRunRepo from "@subscriber.dev/db/repository/workflowRun.repo";

import { mergeChannels, WorkflowService } from "../workflow.service.js";

vi.mock("../audienceQuery.js", () => ({
  resolveAudienceSubscriberIds: vi.fn(),
}));

vi.mock("@subscriber.dev/db/repository/workflow.repo", () => ({
  getWorkflowByKey: vi.fn(),
  getWorkflowByPublicId: vi.fn(),
  listStepsForWorkflow: vi.fn(),
  listWorkflows: vi.fn(),
  listStepsForWorkflows: vi.fn(),
  listTriggersForWorkflows: vi.fn(),
  createWorkflow: vi.fn(),
  saveWorkflowDefinition: vi.fn(),
  getWorkflowDefinition: vi.fn(),
  softDeleteWorkflow: vi.fn(),
  listTriggersForWorkflow: vi.fn(),
}));

vi.mock("@subscriber.dev/db/repository/environmentIntegrations.repo", () => ({
  listByEnvironment: vi.fn(),
}));

vi.mock("@subscriber.dev/db/repository/workflowBroadcast.repo", () => ({
  createBroadcast: vi.fn(),
  listBroadcastsForWorkflow: vi.fn(),
  getEnvironmentBroadcastByPublicId: vi.fn(),
  getCampaign: vi.fn(),
  getBroadcastStepCounts: vi.fn(),
  getBroadcastBounceBreakdown: vi.fn(),
  transitionBroadcastStatus: vi.fn(),
  cancelPendingStepsForBroadcast: vi.fn(),
  pauseBroadcast: vi.fn(),
  resumeBroadcast: vi.fn(),
  countRunsForBroadcast: vi.fn(),
}));

vi.mock("@subscriber.dev/db/repository/workflowRun.repo", () => ({
  createRunWithSteps: vi.fn(),
  getRunByIdempotencyKey: vi.fn(),
  listUnqueuedPendingSteps: vi.fn(),
  setRunStepBullJobId: vi.fn(),
  cancelPendingForSubscriber: vi.fn(),
  listRunsForWorkflow: vi.fn(),
  listRunsForEnvironment: vi.fn(),
  getRunStepByPublicId: vi.fn(),
  getWorkflowStepCounts: vi.fn(),
  getWorkflowBounceBreakdown: vi.fn(),
}));

vi.mock("@subscriber.dev/db/repository/subscriber.repo", () => ({
  findSubscriberForUpsert: vi.fn(),
  createSubscriber: vi.fn(),
  createSubscriberPreferences: vi.fn(),
}));

const mockDb = {} as dbClient;

const mockQueue = {
  add: vi.fn(),
  remove: vi.fn(),
};

const mockBroadcastDispatchQueue = {
  add: vi.fn(),
};

const mockBounceEventsQueue = {
  add: vi.fn(),
};

const mockBroadcastResumeQueue = {
  add: vi.fn(),
};

let service: WorkflowService;

beforeEach(() => {
  vi.clearAllMocks();
  mockQueue.remove.mockResolvedValue(undefined);
  vi.mocked(workflowRepo.listTriggersForWorkflow).mockResolvedValue([]);
  vi.mocked(environmentIntegrationsRepo.listByEnvironment).mockResolvedValue(
    [],
  );
  service = new WorkflowService(
    mockQueue as any,
    mockBroadcastDispatchQueue as any,
    mockBounceEventsQueue as any,
    mockBroadcastResumeQueue as any,
    { isEnabled: () => false } as any,
  );
});

// ---------------------------------------------------------------------------
// triggerWorkflow
// ---------------------------------------------------------------------------

const testEnvironment = { id: 10, publicId: "env_test" };

describe("workflow drafts", () => {
  const draft = {
    id: 1,
    publicId: "draft",
    environmentId: 10,
    key: "example",
    name: "Example",
    status: "draft" as const,
    draftRevision: 2,
    type: "automation" as const,
    channels: null,
    description: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    createdBy: null,
    updatedBy: null,
    deletedBy: null,
  };
  const email = {
    type: "email" as const,
    delayMs: 0,
    subject: "Welcome",
    body: "",
    layout: "default" as const,
  };
  beforeEach(() => {
    vi.mocked(workflowRepo.getWorkflowByPublicId).mockResolvedValueOnce(draft);
    vi.mocked(workflowRepo.listStepsForWorkflow).mockResolvedValue([]);
  });
  it("accepts an incomplete step without making it runnable", async () => {
    vi.mocked(workflowRepo.saveWorkflowDefinition).mockResolvedValueOnce({
      workflow: { ...draft, draftRevision: 3 },
      steps: [],
      triggers: [],
    });
    const result = await service.updateWorkflow(
      mockDb,
      testEnvironment,
      "draft",
      { steps: [email], draftRevision: 2, updatedBy: null },
    );
    expect(result).toMatchObject({ status: "draft", draftRevision: 3 });
  });
  it("rejects empty and unfinished drafts on activation", async () => {
    await expect(
      service.updateWorkflow(mockDb, testEnvironment, "draft", {
        draftRevision: 2,
        status: "active",
        updatedBy: null,
      }),
    ).rejects.toThrow(BadRequestException);
    expect(workflowRepo.saveWorkflowDefinition).not.toHaveBeenCalled();
  });
  it("validates replacement steps before activating", async () => {
    await expect(
      service.updateWorkflow(mockDb, testEnvironment, "draft", {
        draftRevision: 2,
        status: "active",
        steps: [email],
        updatedBy: null,
      }),
    ).rejects.toThrow(BadRequestException);
    expect(workflowRepo.saveWorkflowDefinition).not.toHaveBeenCalled();
  });
  it("rejects a stale autosave without changing steps", async () => {
    await expect(
      service.updateWorkflow(mockDb, testEnvironment, "draft", {
        draftRevision: 1,
        steps: [email],
        updatedBy: null,
      }),
    ).rejects.toThrow(ConflictException);
    expect(workflowRepo.saveWorkflowDefinition).not.toHaveBeenCalled();
  });
  it("reports a concurrent edit that won the revision check", async () => {
    vi.mocked(workflowRepo.saveWorkflowDefinition).mockResolvedValueOnce(
      undefined,
    );
    await expect(
      service.updateWorkflow(mockDb, testEnvironment, "draft", {
        draftRevision: 2,
        name: "Test",
        updatedBy: null,
      }),
    ).rejects.toThrow(ConflictException);
  });
});

describe("duplicateWorkflow", () => {
  it("rejects missing or inaccessible workflows", async () => {
    vi.mocked(workflowRepo.getWorkflowDefinition).mockResolvedValueOnce(
      undefined,
    );
    await expect(
      service.duplicateWorkflow(mockDb, testEnvironment, "missing", null),
    ).rejects.toThrow(NotFoundException);
    expect(workflowRepo.getWorkflowDefinition).toHaveBeenCalledWith(
      mockDb,
      10,
      "missing",
    );
    expect(workflowRepo.createWorkflow).not.toHaveBeenCalled();
  });
  it("copies the original webhook and event rules paused, redacting the response", async () => {
    const dates = { createdAt: new Date(), updatedAt: new Date() };
    const workflow = {
      ...dates,
      id: 1,
      environmentId: 10,
      publicId: "source",
      draftRevision: 0,
      key: "invoice",
      name: "Invoice",
      type: "automation" as const,
      status: "active" as const,
      channels: null,
      description: null,
      deletedAt: null,
      deletedBy: null,
      createdBy: null,
      updatedBy: null,
    };
    const steps = [
      {
        ...dates,
        id: 1,
        workflowId: 1,
        publicId: "step",
        stepOrder: 0,
        type: "webhook",
        delayMs: 1000,
        config: { url: "https://example.com/private/1234", body: "{}" },
      },
    ];
    const event = {
      createdAt: new Date(),
      workflowId: 1,
      environmentId: 10,
      source: "stripe",
    };
    const triggers = [
      { ...event, id: 1, action: "start" as const, event: "invoice.paid" },
      { ...event, id: 2, action: "exit" as const, event: "invoice.voided" },
    ];
    vi.mocked(workflowRepo.getWorkflowDefinition).mockResolvedValueOnce({
      ...workflow,
      steps,
      triggers,
    });
    vi.mocked(workflowRepo.createWorkflow).mockResolvedValueOnce({
      workflow: { ...workflow, id: 2, publicId: "copy", status: "paused" },
      steps,
      triggers,
    });
    const result = await service.duplicateWorkflow(
      mockDb,
      testEnvironment,
      "source",
      42,
    );
    expect(workflowRepo.createWorkflow).toHaveBeenCalledWith(
      mockDb,
      expect.objectContaining({
        environmentId: 10,
        createdBy: 42,
        status: "paused",

        name: "Copy of Invoice",
        steps,
        triggers: [triggers[0]],
        exitConditions: [triggers[1]],
      }),
    );
    expect(
      vi.mocked(workflowRepo.createWorkflow).mock.calls[0]?.[1].key,
    ).toMatch(/^invoice-copy-.+/);
    expect(result.steps[0]?.url).toBe("https://example.com/***1234");
  });
});

describe("listWorkflows", () => {
  it("batches children for the page and keeps them with their workflow", async () => {
    vi.mocked(workflowRepo.listWorkflows).mockResolvedValue(
      [2, 1].map((id) => ({
        id,
        publicId: String(id),
        runs: id === 2 ? [{ triggeredAt: new Date(0) }] : [],
        createdAt: new Date(),
        updatedAt: new Date(),
      })) as any,
    );
    vi.mocked(workflowRepo.listStepsForWorkflows).mockResolvedValue([
      { workflowId: 1, publicId: "step", config: {}, type: "delay" },
    ] as any);
    vi.mocked(workflowRepo.listTriggersForWorkflows).mockResolvedValue([
      {
        workflowId: 2,
        action: "start",
        source: "stripe",
        event: "invoice.paid",
      },
    ] as any);
    const page = await service.listWorkflows(mockDb, testEnvironment, {
      limit: 2,
      offset: 1,
    });
    expect(workflowRepo.listStepsForWorkflows).toHaveBeenCalledExactlyOnceWith(
      mockDb,
      [2, 1],
    );
    expect(
      workflowRepo.listTriggersForWorkflows,
    ).toHaveBeenCalledExactlyOnceWith(mockDb, [2, 1]);
    expect(page.workflows.map((w) => w.lastTriggeredAt)).toEqual([
      new Date(0).toISOString(),
      null,
    ]);
    expect(page.workflows).toMatchObject([
      { publicId: "2", steps: [], triggers: [{ event: "invoice.paid" }] },
      { publicId: "1", steps: [{ publicId: "step" }], triggers: [] },
    ]);
  });
});

describe("triggerWorkflow", () => {
  const workflow = { id: 1, key: "user-signup", status: "active" as const };
  const steps = [
    {
      id: 10,
      stepOrder: 0,
      type: "email",
      delayMs: 0,
      config: { subject: "a", body: "a" },
    },
    {
      id: 11,
      stepOrder: 1,
      type: "email",
      delayMs: 172_800_000,
      config: { subject: "b", body: "b" },
    },
  ];
  const subscriber = { id: 100 };

  it("throws NotFoundException when the workflow key doesn't match", async () => {
    vi.mocked(workflowRepo.getWorkflowByKey).mockResolvedValue(undefined);

    await expect(
      service.triggerWorkflow(mockDb, 10, {
        key: "missing",
        subscriber: { email: "a@example.com" },
        triggeredBy: 1,
      }),
    ).rejects.toThrow(NotFoundException);
  });

  it("returns triggered:false without creating a run when the workflow is a draft", async () => {
    vi.mocked(workflowRepo.getWorkflowByKey, {
      partial: true,
    }).mockResolvedValue({
      ...workflow,
      status: "draft",
    });

    const result = await service.triggerWorkflow(mockDb, 10, {
      key: "user-signup",
      subscriber: { email: "a@example.com" },
      triggeredBy: 1,
    });

    expect(result).toEqual({ triggered: false, reason: "workflow_draft" });
    expect(workflowRunRepo.createRunWithSteps).not.toHaveBeenCalled();
  });

  it("returns triggered:false without creating a run when the workflow is paused", async () => {
    vi.mocked(workflowRepo.getWorkflowByKey).mockResolvedValue({
      ...workflow,
      status: "paused",
    } as any);

    const result = await service.triggerWorkflow(mockDb, 10, {
      key: "user-signup",
      subscriber: { email: "a@example.com" },
      triggeredBy: 1,
    });

    expect(result).toEqual({ triggered: false, reason: "workflow_paused" });
    expect(workflowRunRepo.createRunWithSteps).not.toHaveBeenCalled();
  });

  it("returns triggered:false when the workflow has no steps", async () => {
    vi.mocked(workflowRepo.getWorkflowByKey).mockResolvedValue(workflow as any);
    vi.mocked(workflowRepo.listStepsForWorkflow).mockResolvedValue([]);

    const result = await service.triggerWorkflow(mockDb, 10, {
      key: "user-signup",
      subscriber: { email: "a@example.com" },
      triggeredBy: 1,
    });

    expect(result).toEqual({
      triggered: false,
      reason: "workflow_has_no_steps",
    });
  });

  it("throws NotFoundException when no subscriber matches and there's no email", async () => {
    vi.mocked(workflowRepo.getWorkflowByKey).mockResolvedValue(workflow as any);
    vi.mocked(workflowRepo.listStepsForWorkflow).mockResolvedValue(
      steps as any,
    );
    vi.mocked(subscriberRepo.findSubscriberForUpsert).mockResolvedValue(
      undefined,
    );

    await expect(
      service.triggerWorkflow(mockDb, 10, {
        key: "user-signup",
        subscriber: { externalId: "user_1" },
        triggeredBy: 1,
      }),
    ).rejects.toThrow(NotFoundException);
    expect(subscriberRepo.createSubscriber).not.toHaveBeenCalled();
  });

  it("creates the subscriber when no one matches the email, then runs the workflow for them", async () => {
    vi.mocked(workflowRepo.getWorkflowByKey).mockResolvedValue(workflow as any);
    vi.mocked(workflowRepo.listStepsForWorkflow).mockResolvedValue(
      steps as any,
    );
    vi.mocked(subscriberRepo.findSubscriberForUpsert).mockResolvedValue(
      undefined,
    );
    vi.mocked(subscriberRepo.createSubscriber).mockResolvedValue(
      subscriber as any,
    );
    vi.mocked(workflowRunRepo.createRunWithSteps).mockResolvedValue({
      run: { id: 5, publicId: "run_abc" },
      runSteps: [],
    } as any);

    const result = await service.triggerWorkflow(mockDb, 10, {
      key: "user-signup",
      subscriber: {
        email: "a@example.com",
        externalId: "user_1",
        firstName: "Jane",
      },
      triggeredBy: 1,
      createdVia: "mcp",
    });

    expect(result).toEqual({ triggered: true, runPublicId: "run_abc" });
    expect(subscriberRepo.createSubscriber).toHaveBeenCalledWith(mockDb, {
      environmentId: 10,
      email: "a@example.com",
      externalId: "user_1",
      firstName: "Jane",
      createdBy: 1,
      createdVia: "mcp",
    });
    expect(subscriberRepo.createSubscriberPreferences).toHaveBeenCalledWith(
      mockDb,
      { subscriberId: 100, email: true },
    );
    expect(workflowRunRepo.createRunWithSteps).toHaveBeenCalledWith(
      mockDb,
      expect.objectContaining({ subscriberId: 100 }),
    );
  });

  it("uses the subscriber a concurrent trigger created when the insert hits a unique violation", async () => {
    vi.mocked(workflowRepo.getWorkflowByKey).mockResolvedValue(workflow as any);
    vi.mocked(workflowRepo.listStepsForWorkflow).mockResolvedValue(
      steps as any,
    );
    vi.mocked(subscriberRepo.findSubscriberForUpsert)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(subscriber as any);
    vi.mocked(subscriberRepo.createSubscriber).mockRejectedValue(
      Object.assign(new Error("duplicate"), { code: "23505" }),
    );
    vi.mocked(workflowRunRepo.createRunWithSteps).mockResolvedValue({
      run: { id: 5, publicId: "run_abc" },
      runSteps: [],
    } as any);

    const result = await service.triggerWorkflow(mockDb, 10, {
      key: "user-signup",
      subscriber: { email: "a@example.com" },
      triggeredBy: 1,
    });

    expect(result).toEqual({ triggered: true, runPublicId: "run_abc" });
    expect(subscriberRepo.createSubscriberPreferences).not.toHaveBeenCalled();
  });

  it("schedules each step with its cumulative delay and stores the returned BullMQ job id", async () => {
    vi.mocked(workflowRepo.getWorkflowByKey).mockResolvedValue(workflow as any);
    vi.mocked(workflowRepo.listStepsForWorkflow).mockResolvedValue(
      steps as any,
    );
    vi.mocked(subscriberRepo.findSubscriberForUpsert).mockResolvedValue(
      subscriber as any,
    );

    const run = { id: 5, publicId: "run_abc" };
    // Freeze the clock so delays (scheduledAt - now) are exact, and return
    // each step with its planned scheduledAt like the real insert does.
    vi.useFakeTimers({ toFake: ["Date"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    vi.mocked(workflowRunRepo.createRunWithSteps).mockImplementation(
      async (_db, data) =>
        ({
          run,
          runSteps: data.steps.map((step, i) => ({
            id: 200 + i,
            stepOrder: i,
            scheduledAt: step.scheduledAt,
          })),
        }) as any,
    );
    mockQueue.add
      .mockResolvedValueOnce({ id: "job-200" })
      .mockResolvedValueOnce({ id: "job-201" });

    const result = await service.triggerWorkflow(mockDb, 10, {
      key: "user-signup",
      subscriber: { email: "a@example.com" },
      triggeredBy: 1,
    });

    expect(result).toEqual({ triggered: true, runPublicId: "run_abc" });

    // step 0 has delayMs 0 -> cumulative 0; step 1 has delayMs 172_800_000 -> cumulative 172_800_000
    expect(mockQueue.add).toHaveBeenNthCalledWith(
      1,
      "send-step",
      { runStepId: 200 },
      expect.objectContaining({ delay: 0, jobId: "run-step-200" }),
    );
    expect(mockQueue.add).toHaveBeenNthCalledWith(
      2,
      "send-step",
      { runStepId: 201 },
      expect.objectContaining({ delay: 172_800_000, jobId: "run-step-201" }),
    );

    expect(workflowRunRepo.setRunStepBullJobId).toHaveBeenCalledWith(
      mockDb,
      200,
      "job-200",
    );
    expect(workflowRunRepo.setRunStepBullJobId).toHaveBeenCalledWith(
      mockDb,
      201,
      "job-201",
    );
  });
});

describe("triggerWorkflow with an idempotency key", () => {
  const input = {
    key: "user-signup",
    subscriber: { email: "a@example.com" },
    triggeredBy: 1,
    idempotencyKey: "inbound:1:user-signup",
  };

  beforeEach(() => {
    vi.mocked(workflowRepo.getWorkflowByKey).mockResolvedValue({
      id: 1,
      status: "active",
    } as any);
    vi.mocked(workflowRepo.listStepsForWorkflow).mockResolvedValue([
      { id: 10, stepOrder: 0, type: "email", delayMs: 0, config: {} },
    ] as any);
    vi.mocked(subscriberRepo.findSubscriberForUpsert).mockResolvedValue({
      id: 100,
    } as any);
    vi.mocked(workflowRunRepo.listUnqueuedPendingSteps).mockResolvedValue([]);
  });

  it("stores the key on the new run", async () => {
    vi.mocked(workflowRunRepo.getRunByIdempotencyKey).mockResolvedValue(
      undefined,
    );
    vi.mocked(workflowRunRepo.createRunWithSteps).mockResolvedValue({
      run: { id: 5, publicId: "run_abc" },
      runSteps: [],
    } as any);

    await expect(service.triggerWorkflow(mockDb, 10, input)).resolves.toEqual({
      triggered: true,
      runPublicId: "run_abc",
    });
    expect(workflowRunRepo.createRunWithSteps).toHaveBeenCalledWith(
      mockDb,
      expect.objectContaining({ idempotencyKey: "inbound:1:user-signup" }),
    );
  });

  it("returns the existing run on a retry instead of creating another, queuing any of its steps that never were", async () => {
    const stranded = [{ id: 200, scheduledAt: new Date() }];
    vi.mocked(workflowRunRepo.getRunByIdempotencyKey).mockResolvedValue({
      id: 5,
      publicId: "run_abc",
    });
    vi.mocked(workflowRunRepo.listUnqueuedPendingSteps).mockResolvedValue(
      stranded,
    );
    mockQueue.add.mockResolvedValue({ id: "run-step-200" });

    await expect(service.triggerWorkflow(mockDb, 10, input)).resolves.toEqual({
      triggered: true,
      runPublicId: "run_abc",
    });
    expect(workflowRunRepo.createRunWithSteps).not.toHaveBeenCalled();
    expect(mockQueue.add).toHaveBeenCalledWith(
      "send-step",
      { runStepId: 200 },
      expect.objectContaining({ jobId: "run-step-200" }),
    );
  });

  it("returns the winner's run when a concurrent trigger with the same key hits the unique constraint", async () => {
    vi.mocked(workflowRunRepo.getRunByIdempotencyKey)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ id: 5, publicId: "run_abc" });
    vi.mocked(workflowRunRepo.createRunWithSteps).mockRejectedValue(
      Object.assign(new Error("Failed query"), { cause: { code: "23505" } }),
    );

    await expect(service.triggerWorkflow(mockDb, 10, input)).resolves.toEqual({
      triggered: true,
      runPublicId: "run_abc",
    });
  });

  it("rethrows a unique-constraint clash when no trigger was given a key", async () => {
    const clash = Object.assign(new Error("Failed query"), {
      cause: { code: "23505" },
    });
    vi.mocked(workflowRunRepo.createRunWithSteps).mockRejectedValue(clash);

    await expect(
      service.triggerWorkflow(mockDb, 10, {
        ...input,
        idempotencyKey: undefined,
      }),
    ).rejects.toBe(clash);
    expect(workflowRunRepo.getRunByIdempotencyKey).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// cancelPendingRunsForSubscriber
// ---------------------------------------------------------------------------

describe("cancelPendingRunsForSubscriber", () => {
  it("leaves claimed jobs alone when there is nothing safe to remove", async () => {
    vi.mocked(workflowRunRepo.cancelPendingForSubscriber).mockResolvedValueOnce(
      { count: 1, jobIds: [] },
    );
    await expect(
      service.cancelPendingRunsForSubscriber(mockDb, 100, "opted out"),
    ).resolves.toBe(1);
    expect(mockQueue.remove).not.toHaveBeenCalled();
  });
  it("removes only jobs returned by the database and tolerates already removed jobs", async () => {
    vi.mocked(workflowRunRepo.cancelPendingForSubscriber).mockResolvedValueOnce(
      { count: 1, jobIds: ["run-step-1", "run-step-2"] },
    );
    mockQueue.remove.mockRejectedValueOnce(new Error("not found"));
    const scope = { workflowId: 7, keepIdempotencyKey: "inbound:1:7" };
    await expect(
      service.cancelPendingRunsForSubscriber(mockDb, 100, "exited", scope),
    ).resolves.toBe(1);
    expect(workflowRunRepo.cancelPendingForSubscriber).toHaveBeenCalledWith(
      mockDb,
      100,
      "exited",
      scope,
    );
    expect(mockQueue.remove).toHaveBeenCalledWith("run-step-1");
    expect(mockQueue.remove).toHaveBeenCalledWith("run-step-2");
  });
  it("keeps jobs when database cancellation fails", async () => {
    vi.mocked(workflowRunRepo.cancelPendingForSubscriber).mockRejectedValueOnce(
      new Error("offline"),
    );
    await expect(
      service.cancelPendingRunsForSubscriber(mockDb, 100, "exited"),
    ).rejects.toThrow("offline");
    expect(mockQueue.remove).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// createWorkflow
// ---------------------------------------------------------------------------

describe("createWorkflow", () => {
  it("creates a paused workflow with the supplied email settings", async () => {
    const workflow = {
      publicId: "wf_abc",
      key: "user-signup",
      name: "Signup",
      description: null,
      status: "paused" as const,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    vi.mocked(workflowRepo.createWorkflow).mockResolvedValue({
      workflow,
      triggers: [],
      steps: [
        {
          publicId: "step_1",
          stepOrder: 0,
          type: "email",
          delayMs: 0,
          config: { subject: "hi", body: "hi" },
        },
      ],
    } as any);

    const result = await service.createWorkflow(mockDb, testEnvironment, {
      key: "user-signup",
      name: "Signup",
      type: "automation",
      status: "paused",
      steps: [
        {
          type: "email",
          delayMs: 0,
          subject: "hi",
          body: "hi",
          layout: "default",
        },
      ],
      createdBy: 1,
    });

    expect(workflowRepo.createWorkflow).toHaveBeenCalledWith(
      mockDb,
      expect.objectContaining({
        status: "paused",
        steps: [
          {
            type: "email",
            delayMs: 0,
            config: { subject: "hi", body: "hi", layout: "default" },
          },
        ],
      }),
    );
    expect(result.steps[0]).toEqual(
      expect.objectContaining({ subject: "hi", body: "hi" }),
    );
  });

  it("passes webhook step config straight through, without email fields bleeding in", async () => {
    const workflow = {
      publicId: "wf_abc",
      key: "user-signup",
      name: "Signup",
      description: null,
      status: "active" as const,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const webhookConfig = {
      url: "https://discord.com/api/webhooks/xyz",
      body: '{"content":"hi"}',
    };
    vi.mocked(workflowRepo.createWorkflow).mockResolvedValue({
      workflow,
      triggers: [],
      steps: [
        {
          publicId: "step_1",
          stepOrder: 0,
          type: "webhook",
          delayMs: 0,
          config: webhookConfig,
        },
      ],
    } as any);

    const result = await service.createWorkflow(mockDb, testEnvironment, {
      key: "user-signup",
      name: "Signup",
      type: "automation",
      steps: [{ type: "webhook", delayMs: 0, ...webhookConfig }],
      createdBy: 1,
    });

    expect(workflowRepo.createWorkflow).toHaveBeenCalledWith(
      mockDb,
      expect.objectContaining({
        steps: [{ type: "webhook", delayMs: 0, config: webhookConfig }],
      }),
    );
    expect(result.steps[0]).toEqual(
      expect.objectContaining({
        url: "https://discord.com/***/xyz",
        body: webhookConfig.body,
      }),
    );
    expect(result.steps[0]).not.toHaveProperty("subject");
  });
});

// ---------------------------------------------------------------------------
// updateWorkflow – webhook URL redaction
// ---------------------------------------------------------------------------

describe("workflow triggers", () => {
  const workflow = {
    id: 1,
    channels: null,
    draftRevision: 0,
    deletedAt: null,
    deletedBy: null,
    createdBy: null,
    updatedBy: null,
    publicId: "wf_abc",
    environmentId: 10,
    key: "trial-welcome",
    name: "Trial welcome",
    description: null,
    status: "active" as const,
    type: "automation" as const,
    createdAt: new Date(0),
    updatedAt: new Date(0),
  };
  const steps = [
    {
      type: "email" as const,
      delayMs: 0,
      subject: "s",
      body: "b",
      layout: "default" as const,
    },
  ];

  function connectStripe(
    config: Record<string, unknown> = { webhookStatus: "automatic" },
  ) {
    vi.mocked(environmentIntegrationsRepo.listByEnvironment).mockResolvedValue([
      { type: "cloudflare", encryptedSecret: "x" },
      {
        type: "stripe",
        encryptedSecret: "x",
        config,
      },
    ] as any);
  }

  const create = (overrides: Record<string, unknown>) =>
    service.createWorkflow(mockDb, testEnvironment, {
      key: "trial-welcome",
      name: "Trial welcome",
      type: "automation",
      steps,
      createdBy: 1,
      ...overrides,
    });

  it("saves the triggers once each and returns them labelled and active", async () => {
    connectStripe();
    vi.mocked(workflowRepo.createWorkflow).mockImplementation(
      async (_db, data) =>
        ({
          workflow,
          steps: [],
          triggers: [
            ...(data.triggers ?? []).map((t) => ({ ...t, action: "start" })),
            ...(data.exitConditions ?? []).map((t) => ({
              ...t,
              action: "exit",
            })),
          ],
        }) as any,
    );

    const result = await create({
      triggers: [
        { source: "stripe", event: "trial_started" },
        { source: "stripe", event: "trial_started" },
        { source: "stripe", event: "checkout.session.completed" },
      ],
    });

    expect(workflowRepo.createWorkflow).toHaveBeenCalledWith(
      mockDb,
      expect.objectContaining({
        triggers: [
          { source: "stripe", event: "trial_started" },
          { source: "stripe", event: "checkout.session.completed" },
        ],
      }),
    );
    expect(result.triggers).toEqual([
      {
        source: "stripe",
        event: "trial_started",
        label: "Trial started",
        active: true,
      },
      {
        source: "stripe",
        event: "checkout.session.completed",
        label: "checkout.session.completed",
        active: true,
      },
    ]);
  });

  it("refuses new triggers when Stripe only has an API key", async () => {
    connectStripe({ webhookToken: "pending" });
    await expect(
      create({ triggers: [{ source: "stripe", event: "trial_started" }] }),
    ).rejects.toThrow("Connect the Stripe integration");
    expect(workflowRepo.createWorkflow).not.toHaveBeenCalled();
  });

  it("refuses triggers until the source's integration is connected", async () => {
    await expect(
      create({ triggers: [{ source: "stripe", event: "trial_started" }] }),
    ).rejects.toThrow(
      "Connect the Stripe integration before adding its triggers",
    );
    expect(workflowRepo.createWorkflow).not.toHaveBeenCalled();
  });

  it.each([
    [
      { source: "polar", event: "trial_started" },
      'Unknown trigger source "polar"',
    ],
    [
      { source: "stripe", event: "trial_begun" },
      'Unknown Stripe event "trial_begun"',
    ],
  ])("rejects %o", async (trigger, message) => {
    connectStripe();
    await expect(create({ triggers: [trigger] })).rejects.toThrow(message);
  });

  it("refuses triggers on a broadcast workflow", async () => {
    connectStripe();
    await expect(
      create({
        type: "broadcast",
        triggers: [{ source: "stripe", event: "trial_started" }],
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it("replaces the triggers on update, and keeps them when omitted", async () => {
    connectStripe();
    vi.mocked(workflowRepo.getWorkflowByPublicId).mockResolvedValue(workflow);
    vi.mocked(workflowRepo.saveWorkflowDefinition).mockResolvedValue({
      workflow,
      steps: [],
      triggers: [],
    });

    await service.updateWorkflow(mockDb, testEnvironment, "wf_abc", {
      triggers: [{ source: "stripe", event: "payment_failed" }],
      updatedBy: 1,
    });
    expect(workflowRepo.saveWorkflowDefinition).toHaveBeenCalledWith(
      mockDb,
      workflow,
      expect.anything(),
      undefined,
      [{ source: "stripe", event: "payment_failed" }],
      undefined,
    );

    vi.mocked(workflowRepo.saveWorkflowDefinition).mockClear();
    await service.updateWorkflow(mockDb, testEnvironment, "wf_abc", {
      name: "Renamed",
      updatedBy: 1,
    });
    expect(workflowRepo.saveWorkflowDefinition).toHaveBeenCalledWith(
      mockDb,
      workflow,
      expect.anything(),
      undefined,
      undefined,
      undefined,
    );
  });

  it("keeps a workflow's existing triggers editable while their integration is disconnected, but refuses new ones", async () => {
    vi.mocked(workflowRepo.getWorkflowByPublicId).mockResolvedValue(workflow);
    vi.mocked(workflowRepo.saveWorkflowDefinition).mockResolvedValue({
      workflow,
      steps: [],
      triggers: [],
    });
    vi.mocked(workflowRepo.listTriggersForWorkflow).mockResolvedValue([
      { action: "start", source: "stripe", event: "trial_started" },
      { action: "start", source: "stripe", event: "payment_failed" },
    ] as any);

    await service.updateWorkflow(mockDb, testEnvironment, "wf_abc", {
      triggers: [{ source: "stripe", event: "trial_started" }],
      updatedBy: 1,
    });
    expect(workflowRepo.saveWorkflowDefinition).toHaveBeenCalledWith(
      mockDb,
      workflow,
      expect.anything(),
      undefined,
      [{ source: "stripe", event: "trial_started" }],
      undefined,
    );

    await expect(
      service.updateWorkflow(mockDb, testEnvironment, "wf_abc", {
        triggers: [
          { source: "stripe", event: "trial_started" },
          { source: "stripe", event: "trial_ending" },
        ],
        updatedBy: 1,
      }),
    ).rejects.toThrow(
      "Connect the Stripe integration before adding its triggers",
    );
  });

  it("saves exit conditions alongside triggers and returns them separately", async () => {
    connectStripe();
    vi.mocked(workflowRepo.createWorkflow).mockImplementation(
      async (_db, data) =>
        ({
          workflow,
          steps: [],
          triggers: [
            ...(data.triggers ?? []).map((t) => ({ ...t, action: "start" })),
            ...(data.exitConditions ?? []).map((t) => ({
              ...t,
              action: "exit",
            })),
          ],
        }) as any,
    );

    const result = await create({
      triggers: [{ source: "stripe", event: "trial_started" }],
      exitConditions: [{ source: "stripe", event: "trial_converted" }],
    });

    expect(workflowRepo.createWorkflow).toHaveBeenCalledWith(
      mockDb,
      expect.objectContaining({
        triggers: [{ source: "stripe", event: "trial_started" }],
        exitConditions: [{ source: "stripe", event: "trial_converted" }],
      }),
    );
    expect(result.triggers).toEqual([
      expect.objectContaining({ event: "trial_started" }),
    ]);
    expect(result.exitConditions).toEqual([
      {
        source: "stripe",
        event: "trial_converted",
        label: "Trial converted to paid",
        active: true,
      },
    ]);
  });

  it("validates exit conditions like triggers", async () => {
    await expect(
      create({
        exitConditions: [{ source: "stripe", event: "trial_started" }],
      }),
    ).rejects.toThrow("Connect the Stripe integration");
    connectStripe();
    await expect(
      create({ exitConditions: [{ source: "stripe", event: "nope" }] }),
    ).rejects.toThrow('Unknown Stripe event "nope"');
  });

  it("replaces exit conditions on update without touching the triggers", async () => {
    connectStripe();
    vi.mocked(workflowRepo.getWorkflowByPublicId).mockResolvedValue(workflow);
    vi.mocked(workflowRepo.saveWorkflowDefinition).mockResolvedValue({
      workflow,
      steps: [],
      triggers: [],
    });

    await service.updateWorkflow(mockDb, testEnvironment, "wf_abc", {
      exitConditions: [{ source: "stripe", event: "trial_converted" }],
      updatedBy: 1,
    });

    expect(workflowRepo.saveWorkflowDefinition).toHaveBeenCalledTimes(1);
    expect(workflowRepo.saveWorkflowDefinition).toHaveBeenCalledWith(
      mockDb,
      workflow,
      expect.anything(),
      undefined,
      undefined,
      [{ source: "stripe", event: "trial_converted" }],
    );
  });

  it("links to the editor only when the workflow has an email step", async () => {
    const step = {
      id: 1,
      workflowId: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
      stepOrder: 0,
      delayMs: 0,
    };
    vi.mocked(workflowRunRepo.getWorkflowStepCounts).mockResolvedValue({
      sent: 0,
      failed: 0,
      skipped: 0,
      pending: 0,
      bounced: 0,
    } as any);
    vi.mocked(workflowRunRepo.getWorkflowBounceBreakdown).mockResolvedValue({
      hard: 0,
      soft: 0,
    } as any);

    vi.mocked(workflowRepo.getWorkflowDefinition).mockResolvedValueOnce({
      ...workflow,
      triggers: [],
      steps: [{ ...step, publicId: "st_1", type: "email", config: {} }],
    });
    const withEmail = await service.getWorkflow(
      mockDb,
      testEnvironment,
      "wf_abc",
    );
    expect(withEmail.editUrl).toMatch(/\/editor\/env_test\/wf_abc$/);

    vi.mocked(workflowRepo.getWorkflowDefinition).mockResolvedValueOnce({
      ...workflow,
      triggers: [],
      steps: [
        {
          ...step,
          publicId: "st_2",
          type: "webhook",
          config: { url: "https://example.com/hook", body: "{}" },
        },
      ],
    });
    const webhookOnly = await service.getWorkflow(
      mockDb,
      testEnvironment,
      "wf_abc",
    );
    expect(webhookOnly.editUrl).toBeUndefined();
  });

  it("shows triggers as inactive while their integration is disconnected", async () => {
    vi.mocked(workflowRepo.getWorkflowDefinition).mockResolvedValueOnce({
      ...workflow,
      steps: [],
      triggers: [
        {
          id: 1,
          workflowId: 1,
          environmentId: 10,
          createdAt: new Date(),
          action: "start",
          source: "stripe",
          event: "trial_started",
        },
      ],
    });
    vi.mocked(workflowRunRepo.getWorkflowStepCounts).mockResolvedValue({
      sent: 0,
      failed: 0,
      skipped: 0,
      pending: 0,
      bounced: 0,
    } as any);
    vi.mocked(workflowRunRepo.getWorkflowBounceBreakdown).mockResolvedValue({
      hard: 0,
      soft: 0,
    } as any);

    const result = await service.getWorkflow(mockDb, testEnvironment, "wf_abc");

    expect(result.triggers).toEqual([
      expect.objectContaining({ event: "trial_started", active: false }),
    ]);
  });
});

describe("updateWorkflow webhook URLs", () => {
  const realUrl = "https://discord.com/api/webhooks/123/secret-token";
  const workflow = {
    id: 1,
    environmentId: 10,
    channels: null,
    draftRevision: 0,
    deletedAt: null,
    deletedBy: null,
    createdBy: null,
    updatedBy: null,
    publicId: "wf_abc",
    key: "user-signup",
    name: "Signup",
    description: null,
    status: "active" as const,
    type: "automation" as const,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  beforeEach(() => {
    vi.mocked(workflowRepo.getWorkflowByPublicId).mockResolvedValue(workflow);
    vi.mocked(workflowRepo.listStepsForWorkflow).mockResolvedValue([
      stored(realUrl, 0),
    ]);
    vi.mocked(workflowRepo.saveWorkflowDefinition).mockImplementation(
      (_db, _existing, changes, steps) =>
        Promise.resolve({
          workflow: { ...workflow, status: changes.status ?? workflow.status },
          triggers: [],
          steps: (steps ?? []).map((s, i) => ({ ...stored("", i), ...s })),
        }),
    );
  });

  function stored(url: string, index: number) {
    return {
      id: index + 1,
      workflowId: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
      publicId: "step_" + index,
      stepOrder: index,
      type: "webhook",
      delayMs: 0,
      config: { url, body: "{}" },
    };
  }

  it("preserves colliding webhook destinations even when reversed and then removed", async () => {
    const other = "https://discord.com/api/webhooks/456/other-token";
    const steps = [realUrl, other].map((url) => ({
      type: "webhook" as const,
      url,
      body: "{}",
      delayMs: 0,
    }));
    const result = await service.updateWorkflow(
      mockDb,
      testEnvironment,
      "wf_abc",
      { steps, updatedBy: null },
    );
    expect(result.steps.map((s) => s.url)).toEqual([
      "https://discord.com/***oken#step_0",
      "https://discord.com/***oken#step_1",
    ]);
    vi.mocked(workflowRepo.listStepsForWorkflow).mockResolvedValue([
      stored(realUrl, 0),
      stored(other, 1),
    ]);
    const reversed = result.steps
      .map((s) => ({
        type: "webhook" as const,
        delayMs: 0,
        body: "{}",
        url: s.url ?? "",
      }))
      .reverse();
    for (const input of [reversed, reversed.slice(0, 1)]) {
      await service.updateWorkflow(mockDb, testEnvironment, "wf_abc", {
        steps: input,
        updatedBy: null,
      });
      expect(
        vi
          .mocked(workflowRepo.saveWorkflowDefinition)
          .mock.lastCall?.[3]?.map((s) => s.config.url),
      ).toEqual([other, realUrl].slice(0, input.length));
    }
    await expect(
      service.updateWorkflow(mockDb, testEnvironment, "wf_abc", {
        steps: [
          {
            type: "webhook",
            delayMs: 0,
            body: "{}",
            url: "https://discord.com/***oken",
          },
        ],
        updatedBy: null,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it.each(["active", "paused"] as const)(
    "returns 409 for a duplicate key on a %s workflow",
    async (status) => {
      vi.mocked(workflowRepo.getWorkflowByPublicId).mockResolvedValueOnce({
        ...workflow,
        status,
      });
      vi.mocked(workflowRepo.saveWorkflowDefinition).mockRejectedValueOnce({
        cause: { code: "23505" },
      });
      await expect(
        service.updateWorkflow(mockDb, testEnvironment, "wf_abc", {
          key: "taken",
          updatedBy: null,
        }),
      ).rejects.toThrow(ConflictException);
    },
  );

  it("restores the stored URL when the redacted form is sent back", async () => {
    const result = await service.updateWorkflow(
      mockDb,
      testEnvironment,
      "wf_abc",
      {
        steps: [
          {
            type: "webhook",
            delayMs: 0,
            url: "https://discord.com/***oken",
            body: '{"content":"changed"}',
          },
        ],
        updatedBy: 1,
      },
    );

    expect(
      vi.mocked(workflowRepo.saveWorkflowDefinition).mock.lastCall?.[3],
    ).toEqual([
      {
        type: "webhook",
        delayMs: 0,
        config: { url: realUrl, body: '{"content":"changed"}' },
      },
    ]);
    expect(result.steps[0]?.url).toBe("https://discord.com/***oken");
  });

  it("stores a new URL as given", async () => {
    const newUrl = "https://hooks.slack.com/services/T0/B0/other";
    await service.updateWorkflow(mockDb, testEnvironment, "wf_abc", {
      steps: [{ type: "webhook", delayMs: 0, url: newUrl, body: "{}" }],
      updatedBy: 1,
    });

    expect(
      vi.mocked(workflowRepo.saveWorkflowDefinition).mock.lastCall?.[3],
    ).toEqual([
      { type: "webhook", delayMs: 0, config: { url: newUrl, body: "{}" } },
    ]);
  });
});

// ---------------------------------------------------------------------------
// listRuns
// ---------------------------------------------------------------------------

describe("listRuns", () => {
  it("maps the subscriber and steps for each run", async () => {
    vi.mocked(workflowRepo.getWorkflowByPublicId).mockResolvedValue({
      id: 1,
      key: "user-signup",
    } as any);
    vi.mocked(workflowRunRepo.listRunsForWorkflow).mockResolvedValue([
      {
        publicId: "run_abc",
        status: "active",
        triggeredAt: new Date("2026-01-01T00:00:00Z"),
        completedAt: null,
        subscriber: {
          publicId: "sub_abc",
          email: "alice@example.com",
          name: null,
          externalId: null,
        },
        steps: [
          {
            stepOrder: 0,
            type: "email",
            publicId: "saved_email",
            sentEmail: { runStepId: 12 },
            configSnapshot: { subject: "Hello {{ subscriber.name }}" },
            status: "sent",
            scheduledAt: new Date("2026-01-01T00:00:00Z"),
            sentAt: new Date("2026-01-01T00:00:01Z"),
            updatedAt: new Date("2026-01-01T00:00:02Z"),
            errorMessage: null,
          },
          {
            stepOrder: 1,
            type: "webhook",
            status: "failed",
            scheduledAt: new Date("2026-01-01T00:01:00Z"),
            sentAt: null,
            updatedAt: new Date("2026-01-01T00:01:03Z"),
            errorMessage: "Webhook responded with 405",
          },
        ],
      },
    ] as any);

    const result = await service.listRuns(mockDb, 10, "wf_abc", {
      limit: 20,
      offset: 0,
    });

    expect(result.runs[0]?.subscriber).toEqual({
      publicId: "sub_abc",
      email: "alice@example.com",
      name: null,
      externalId: null,
    });
    expect(result.runs[0]?.steps).toMatchObject([
      {
        type: "email",
        emailPublicId: "saved_email",
        subject: "Hello {{ subscriber.name }}",
        status: "sent",
        sentAt: "2026-01-01T00:00:01.000Z",
        updatedAt: "2026-01-01T00:00:02.000Z",
      },
      {
        type: "webhook",
        status: "failed",
        sentAt: null,
        updatedAt: "2026-01-01T00:01:03.000Z",
      },
    ]);
  });

  it("throws NotFoundException when the workflow does not exist", async () => {
    vi.mocked(workflowRepo.getWorkflowByPublicId).mockResolvedValue(undefined);

    await expect(
      service.listRuns(mockDb, 10, "wf_missing", { limit: 20, offset: 0 }),
    ).rejects.toThrow(NotFoundException);
  });
});

// ---------------------------------------------------------------------------
// listRunsForEnvironment
// ---------------------------------------------------------------------------

describe("listRunsForEnvironment", () => {
  it("maps the workflow, subscriber, and steps for each run", async () => {
    vi.mocked(workflowRunRepo.listRunsForEnvironment).mockResolvedValue([
      {
        publicId: "run_abc",
        status: "active",
        triggeredAt: new Date("2026-01-01T00:00:00Z"),
        completedAt: null,
        workflow: {
          publicId: "wf_abc",
          key: "user-signup",
          name: "User Signup",
        },
        subscriber: {
          publicId: "sub_abc",
          email: "alice@example.com",
          name: null,
          externalId: null,
        },
        steps: [
          {
            stepOrder: 0,
            type: "email",
            configSnapshot: { subject: "Hello" },
            status: "sent",
            scheduledAt: new Date("2026-01-01T00:00:00Z"),
            sentAt: new Date("2026-01-01T00:00:01Z"),
            updatedAt: new Date("2026-01-01T00:00:02Z"),
            errorMessage: null,
          },
          {
            stepOrder: 1,
            type: "webhook",
            status: "failed",
            scheduledAt: new Date("2026-01-01T00:01:00Z"),
            sentAt: null,
            updatedAt: new Date("2026-01-01T00:01:03Z"),
            errorMessage: "Webhook responded with 405",
          },
        ],
      },
    ] as any);

    const result = await service.listRunsForEnvironment(mockDb, 10, {
      limit: 20,
      offset: 0,
    });

    expect(result.runs[0]).toHaveProperty("workflow", {
      publicId: "wf_abc",
      key: "user-signup",
      name: "User Signup",
    });
    expect(result.runs[0]?.subscriber).toEqual({
      publicId: "sub_abc",
      email: "alice@example.com",
      name: null,
      externalId: null,
    });
    expect(result.runs[0]?.steps[0]).not.toHaveProperty("emailPublicId");
    expect(result.runs[0]?.steps).toMatchObject([
      {
        type: "email",
        subject: "Hello",
        status: "sent",
        sentAt: "2026-01-01T00:00:01.000Z",
        updatedAt: "2026-01-01T00:00:02.000Z",
      },
      {
        type: "webhook",
        status: "failed",
        sentAt: null,
        updatedAt: "2026-01-01T00:01:03.000Z",
      },
    ]);
  });
});

// ---------------------------------------------------------------------------
// pauseBroadcast / resumeBroadcast / cancelBroadcast
// ---------------------------------------------------------------------------

describe("broadcast pause/resume/cancel", () => {
  const broadcast = {
    id: 5,
    publicId: "bc_abc",
    status: "queued" as const,
    matchedCount: 100,
    sendOverMs: null,
    pausedAt: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
  };
  const stillSending = {
    pending: 40,
    sent: 60,
    skipped: 0,
    failed: 0,
    cancelled: 0,
    bounced: 0,
  };

  beforeEach(() => {
    vi.mocked(workflowRepo.getWorkflowByPublicId).mockResolvedValue({
      id: 1,
    } as any);
    vi.mocked(
      workflowBroadcastRepo.getEnvironmentBroadcastByPublicId,
    ).mockResolvedValue(broadcast as any);
    vi.mocked(workflowBroadcastRepo.getBroadcastStepCounts).mockResolvedValue(
      stillSending,
    );
    vi.mocked(workflowBroadcastRepo.countRunsForBroadcast).mockResolvedValue(
      100,
    );
  });

  it("pauses a broadcast that's still sending", async () => {
    vi.mocked(workflowBroadcastRepo.pauseBroadcast).mockResolvedValue({
      ...broadcast,
      status: "paused",
    } as any);

    const result = await service.pauseBroadcast(mockDb, 10, "bc_abc");

    expect(result.status).toBe("paused");
    expect(workflowBroadcastRepo.pauseBroadcast).toHaveBeenCalledWith(
      mockDb,
      5,
    );
  });

  it("rejects pausing a broadcast in any other status", async () => {
    vi.mocked(workflowBroadcastRepo.pauseBroadcast).mockResolvedValue(
      undefined,
    );

    await expect(service.pauseBroadcast(mockDb, 10, "bc_abc")).rejects.toThrow(
      ConflictException,
    );
  });

  it.each(["pauseBroadcast", "cancelBroadcast"] as const)(
    "%s rejects a broadcast that has already finished sending",
    async (method) => {
      vi.mocked(workflowBroadcastRepo.getBroadcastStepCounts).mockResolvedValue(
        { ...stillSending, pending: 0, sent: 100 },
      );

      await expect(service[method](mockDb, 10, "bc_abc")).rejects.toThrow(
        "Broadcast has already finished sending",
      );
      expect(workflowBroadcastRepo.pauseBroadcast).not.toHaveBeenCalled();
      expect(
        workflowBroadcastRepo.transitionBroadcastStatus,
      ).not.toHaveBeenCalled();
    },
  );

  it("allows cancelling when some subscribers were skipped (fails open)", async () => {
    vi.mocked(workflowBroadcastRepo.getBroadcastStepCounts).mockResolvedValue({
      ...stillSending,
      pending: 0,
      sent: 97,
    });
    vi.mocked(workflowBroadcastRepo.countRunsForBroadcast).mockResolvedValue(
      97,
    );
    vi.mocked(
      workflowBroadcastRepo.transitionBroadcastStatus,
    ).mockResolvedValue({ ...broadcast, status: "cancelled" } as any);

    await expect(
      service.cancelBroadcast(mockDb, 10, "bc_abc"),
    ).resolves.toEqual(expect.objectContaining({ status: "cancelled" }));
  });

  it("still allows pausing while subscribers are being set up", async () => {
    vi.mocked(workflowBroadcastRepo.getBroadcastStepCounts).mockResolvedValue({
      ...stillSending,
      pending: 0,
      sent: 30,
    });
    vi.mocked(workflowBroadcastRepo.countRunsForBroadcast).mockResolvedValue(
      30,
    );
    vi.mocked(workflowBroadcastRepo.pauseBroadcast).mockResolvedValue({
      ...broadcast,
      status: "paused",
    } as any);

    await expect(service.pauseBroadcast(mockDb, 10, "bc_abc")).resolves.toEqual(
      expect.objectContaining({ status: "paused" }),
    );
  });

  it("persists a resume token and queues one two-pass reschedule", async () => {
    vi.mocked(
      workflowBroadcastRepo.getEnvironmentBroadcastByPublicId,
    ).mockResolvedValue({
      ...broadcast,
      status: "paused",
    } as any);
    vi.mocked(workflowBroadcastRepo.resumeBroadcast).mockResolvedValue({
      ...broadcast,
      status: "queued",
      resumeToken: "cycle",
    } as any);

    const result = await service.resumeBroadcast(mockDb, 10, "bc_abc");

    expect(result.status).toBe("queued");
    expect(workflowBroadcastRepo.resumeBroadcast).toHaveBeenCalledWith(
      mockDb,
      5,
    );
    expect(mockBroadcastResumeQueue.add).toHaveBeenCalledWith(
      "reschedule",
      { broadcastId: 5, resumeToken: "cycle" },
      expect.objectContaining({
        jobId: "broadcast-resume-5-cycle",
        removeOnFail: true,
      }),
    );
  });

  it("rejects resuming a broadcast that isn't paused, without rescheduling", async () => {
    vi.mocked(workflowBroadcastRepo.resumeBroadcast).mockResolvedValue(
      undefined,
    );

    await expect(service.resumeBroadcast(mockDb, 10, "bc_abc")).rejects.toThrow(
      ConflictException,
    );
    expect(mockBroadcastResumeQueue.add).not.toHaveBeenCalled();
  });

  it("cancels the broadcast and every pending step", async () => {
    vi.mocked(
      workflowBroadcastRepo.transitionBroadcastStatus,
    ).mockResolvedValue({ ...broadcast, status: "cancelled" } as any);

    const result = await service.cancelBroadcast(mockDb, 10, "bc_abc");

    expect(result.status).toBe("cancelled");
    expect(
      workflowBroadcastRepo.transitionBroadcastStatus,
    ).toHaveBeenCalledWith(
      mockDb,
      5,
      ["pending", "queued", "paused"],
      "cancelled",
    );
  });

  it("doesn't touch steps when the broadcast can't be cancelled", async () => {
    vi.mocked(
      workflowBroadcastRepo.transitionBroadcastStatus,
    ).mockResolvedValue(undefined);

    await expect(service.cancelBroadcast(mockDb, 10, "bc_abc")).rejects.toThrow(
      ConflictException,
    );
    expect(
      workflowBroadcastRepo.cancelPendingStepsForBroadcast,
    ).not.toHaveBeenCalled();
  });

  it("throws NotFoundException for an unknown broadcast", async () => {
    vi.mocked(
      workflowBroadcastRepo.getEnvironmentBroadcastByPublicId,
    ).mockResolvedValue(undefined);

    await expect(
      service.pauseBroadcast(mockDb, 10, "bc_missing"),
    ).rejects.toThrow(NotFoundException);
  });
});

// ---------------------------------------------------------------------------
describe("getWorkflow", () => {
  it("returns the workflow with derived step-outcome counts", async () => {
    vi.mocked(workflowRepo.getWorkflowDefinition).mockResolvedValue({
      id: 1,
      environmentId: 10,
      draftRevision: 0,
      channels: null,
      deletedAt: null,
      createdBy: null,
      updatedBy: null,
      deletedBy: null,
      triggers: [],
      publicId: "wf_abc",
      key: "user-signup",
      name: "Signup",
      description: null,
      status: "active",
      type: "automation",
      createdAt: new Date("2026-01-01T00:00:00Z"),
      updatedAt: new Date("2026-01-01T00:00:00Z"),
      steps: [
        {
          id: 1,
          workflowId: 1,
          createdAt: new Date(),
          updatedAt: new Date(),
          publicId: "step_1",
          stepOrder: 0,
          type: "email",
          delayMs: 0,
          config: { subject: "hi", body: "hi" },
        },
      ],
    });
    vi.mocked(workflowRunRepo.getWorkflowStepCounts).mockResolvedValue({
      pending: 2,
      sent: 5,
      skipped: 1,
      failed: 1,
      cancelled: 0,
      bounced: 1,
    });
    vi.mocked(workflowRunRepo.getWorkflowBounceBreakdown).mockResolvedValue({
      hard: 1,
      soft: 0,
    });

    const result = await service.getWorkflow(mockDb, testEnvironment, "wf_abc");

    expect(result).toEqual(
      expect.objectContaining({
        publicId: "wf_abc",
        sentCount: 5,
        failedCount: 1,
        skippedCount: 1,
        pendingCount: 2,
        bouncedCount: 1,
        hardBounceCount: 1,
        softBounceCount: 0,
        successRate: 5 / 6,
      }),
    );
    expect(workflowRunRepo.getWorkflowStepCounts).toHaveBeenCalledWith(
      mockDb,
      1,
    );
    expect(workflowRunRepo.getWorkflowBounceBreakdown).toHaveBeenCalledWith(
      mockDb,
      1,
    );
  });

  it("reports a null successRate when there have been no sends or failures yet", async () => {
    vi.mocked(workflowRepo.getWorkflowDefinition).mockResolvedValue({
      id: 1,
      environmentId: 10,
      draftRevision: 0,
      channels: null,
      deletedAt: null,
      createdBy: null,
      updatedBy: null,
      deletedBy: null,
      triggers: [],
      publicId: "wf_abc",
      key: "user-signup",
      name: "Signup",
      description: null,
      status: "active",
      type: "automation",
      createdAt: new Date("2026-01-01T00:00:00Z"),
      updatedAt: new Date("2026-01-01T00:00:00Z"),
      steps: [],
    });
    vi.mocked(workflowRunRepo.getWorkflowStepCounts).mockResolvedValue({
      pending: 3,
      sent: 0,
      skipped: 0,
      failed: 0,
      cancelled: 0,
      bounced: 0,
    });
    vi.mocked(workflowRunRepo.getWorkflowBounceBreakdown).mockResolvedValue({
      hard: 0,
      soft: 0,
    });

    const result = await service.getWorkflow(mockDb, testEnvironment, "wf_abc");

    expect(result.successRate).toBeNull();
  });

  it("throws NotFoundException when the workflow does not exist", async () => {
    vi.mocked(workflowRepo.getWorkflowDefinition).mockResolvedValue(undefined);

    await expect(
      service.getWorkflow(mockDb, testEnvironment, "wf_missing"),
    ).rejects.toThrow(NotFoundException);
    expect(workflowRunRepo.getWorkflowStepCounts).not.toHaveBeenCalled();
    expect(workflowRunRepo.getWorkflowBounceBreakdown).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// getBroadcast
// ---------------------------------------------------------------------------

describe("getBroadcast", () => {
  it("returns the broadcast with derived step-outcome counts", async () => {
    vi.mocked(workflowRepo.getWorkflowByPublicId).mockResolvedValue({
      id: 1,
    } as any);
    vi.mocked(workflowBroadcastRepo.getCampaign).mockResolvedValue({
      broadcast: {
        id: 5,
        publicId: "bc_abc",
        status: "queued",
        matchedCount: 3,
        sendOverMs: null,
        revision: 1,
        updatedAt: new Date("2026-01-02T00:00:00Z"),
        createdAt: new Date("2026-01-01T00:00:00Z"),
      },
    } as any);
    vi.mocked(workflowBroadcastRepo.getBroadcastStepCounts).mockResolvedValue({
      pending: 1,
      sent: 2,
      skipped: 0,
      failed: 0,
      cancelled: 0,
      bounced: 0,
    });
    vi.mocked(
      workflowBroadcastRepo.getBroadcastBounceBreakdown,
    ).mockResolvedValue({ hard: 0, soft: 0 });

    const result = await service.getCampaign(mockDb, 10, "bc_abc");

    expect(result).toMatchObject({
      publicId: "bc_abc",
      status: "queued",
      matchedCount: 3,
      sendOverHours: null,
      revision: 1,
      updatedAt: "2026-01-02T00:00:00.000Z",
      createdAt: "2026-01-01T00:00:00.000Z",
      sentCount: 2,
      failedCount: 0,
      skippedCount: 0,
      pendingCount: 1,
      bouncedCount: 0,
      hardBounceCount: 0,
      softBounceCount: 0,
      successRate: 1,
    });
  });

  it("reports completed once every run exists and nothing is pending", async () => {
    vi.mocked(workflowRepo.getWorkflowByPublicId).mockResolvedValue({
      id: 1,
    } as any);
    vi.mocked(workflowBroadcastRepo.getCampaign).mockResolvedValue({
      broadcast: {
        id: 5,
        publicId: "bc_abc",
        status: "queued",
        matchedCount: 3,
        sendOverMs: null,
        revision: 1,
        updatedAt: new Date("2026-01-02T00:00:00Z"),
        createdAt: new Date("2026-01-01T00:00:00Z"),
      },
    } as any);
    vi.mocked(workflowBroadcastRepo.getBroadcastStepCounts).mockResolvedValue({
      pending: 0,
      sent: 3,
      skipped: 0,
      failed: 0,
      cancelled: 0,
      bounced: 0,
    });
    vi.mocked(
      workflowBroadcastRepo.getBroadcastBounceBreakdown,
    ).mockResolvedValue({ hard: 0, soft: 0 });

    vi.mocked(workflowBroadcastRepo.countRunsForBroadcast).mockResolvedValue(2);
    expect((await service.getCampaign(mockDb, 10, "bc_abc")).status).toBe(
      "queued",
    );

    vi.mocked(workflowBroadcastRepo.countRunsForBroadcast).mockResolvedValue(3);
    expect((await service.getCampaign(mockDb, 10, "bc_abc")).status).toBe(
      "completed",
    );
  });
});
describe("recordBounceEvent", () => {
  it("enqueues a bounce-events job with a deterministic jobId keyed by the run step", async () => {
    vi.mocked(workflowRunRepo.getRunStepByPublicId).mockResolvedValue({
      id: 42,
    } as any);

    await service.recordBounceEvent(mockDb, {
      runStepPublicId: "run_step_abc",
      bounceType: "hard",
      reason: "no such user",
    });

    expect(mockBounceEventsQueue.add).toHaveBeenCalledWith(
      "record-bounce",
      { runStepId: 42, bounceType: "hard", reason: "no such user" },
      expect.objectContaining({ jobId: "bounce-42" }),
    );
  });

  it("throws NotFoundException when the run step doesn't exist", async () => {
    vi.mocked(workflowRunRepo.getRunStepByPublicId).mockResolvedValue(
      undefined,
    );

    await expect(
      service.recordBounceEvent(mockDb, {
        runStepPublicId: "run_step_missing",
        bounceType: "hard",
        reason: "no such user",
      }),
    ).rejects.toThrow(NotFoundException);
    expect(mockBounceEventsQueue.add).not.toHaveBeenCalled();
  });
});

describe("mergeChannels", () => {
  const existing = { email: { fromName: "Jane", replyTo: "jane@acme.com" } };

  it("replaces a channel's settings and keeps channels left out", () => {
    expect(mergeChannels(existing, { email: { fromName: "Acme" } })).toEqual({
      email: { fromName: "Acme" },
    });
    expect(mergeChannels(existing, {})).toEqual(existing);
  });

  it("removes a channel set to null", () => {
    expect(mergeChannels(existing, { email: null })).toEqual({});
    expect(mergeChannels(null, { email: null })).toEqual({});
  });
});
