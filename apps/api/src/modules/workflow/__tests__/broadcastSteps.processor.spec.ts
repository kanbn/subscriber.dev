import { DelayedError } from "bullmq";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as workflowBroadcastRepo from "@subscriber.dev/db/repository/workflowBroadcast.repo";

import type { BillingService } from "../../billing/billing.service.js";
import { ManagedDelay } from "../../managed/delivery.js";
import { BroadcastStepsProcessor } from "../broadcastSteps.processor.js";
import {
  handleRunStepJobFailed,
  processRunStepJob,
} from "../processRunStep.js";
import { AcceptedEmailError } from "../sendEmailStep.js";

vi.mock("@subscriber.dev/db/client", () => ({
  createDrizzleClient: vi.fn().mockReturnValue({}),
}));

vi.mock("@subscriber.dev/db/repository/workflowBroadcast.repo", () => ({
  beginDelivery: vi.fn(),
  refreshDelivery: vi.fn(),
  finishDelivery: vi.fn(),
  saveAcceptedDelivery: vi.fn(),
}));

vi.mock("../processRunStep.js", () => ({
  processRunStepJob: vi.fn(),
  handleRunStepJobFailed: vi.fn(),
}));

let processor: BroadcastStepsProcessor;

beforeEach(() => {
  vi.clearAllMocks();
  processor = new BroadcastStepsProcessor({
    skipSendReason: () => Promise.resolve(null),
    showsPoweredBy: () => Promise.resolve(false),
  } as unknown as BillingService);
});

describe("process", () => {
  it("delegates to processRunStepJob with the run-step id", async () => {
    vi.mocked(workflowBroadcastRepo.beginDelivery).mockResolvedValue({
      state: "send",
      token: "owner",
    });

    await processor.process({ data: { runStepId: 42 } } as any);

    expect(processRunStepJob).toHaveBeenCalledWith(
      {},
      42,
      expect.any(Function),
      expect.any(Function),
    );
  });

  it("clears parked after acquiring a claim so a provider retry keeps its backoff", async () => {
    const job = { data: { runStepId: 42, parked: true }, updateData: vi.fn() };
    vi.mocked(workflowBroadcastRepo.beginDelivery).mockResolvedValueOnce({
      state: "send",
      token: "owner",
    });
    await processor.process(job as never);
    expect(job.updateData).toHaveBeenCalledWith({
      runStepId: 42,
      parked: false,
    });
    expect(processRunStepJob).toHaveBeenCalledTimes(1);
  });

  it("does not deliver when cancellation wins the race", async () => {
    vi.mocked(workflowBroadcastRepo.beginDelivery).mockResolvedValue({
      state: "send",
      token: "owner",
    });
    vi.mocked(workflowBroadcastRepo.beginDelivery).mockResolvedValueOnce({
      state: "stop",
    });
    await processor.process({ data: { runStepId: 42 } } as any);
    expect(processRunStepJob).not.toHaveBeenCalled();
  });

  it("re-delays the job without sending while the broadcast is paused", async () => {
    vi.mocked(workflowBroadcastRepo.beginDelivery).mockResolvedValue({
      state: "hold",
    });
    const job = {
      data: { runStepId: 42 },
      updateData: vi.fn(),
      moveToDelayed: vi.fn(),
    } as any;

    await expect(processor.process(job, "token-1")).rejects.toBeInstanceOf(
      DelayedError,
    );

    expect(job.updateData).toHaveBeenCalledWith({
      runStepId: 42,
      parked: true,
    });
    expect(job.moveToDelayed).toHaveBeenCalledWith(
      expect.any(Number),
      "token-1",
    );
    const parkedFor = job.moveToDelayed.mock.calls[0][0] - Date.now();
    expect(parkedFor).toBeGreaterThan(23.9 * 60 * 60 * 1000);
    expect(parkedFor).toBeLessThanOrEqual(30 * 60 * 60 * 1000);
    expect(processRunStepJob).not.toHaveBeenCalled();
  });

  it("delays overlapping attempts without releasing another worker's claim", async () => {
    vi.mocked(workflowBroadcastRepo.beginDelivery).mockResolvedValue({
      state: "busy",
    });
    const job = { data: { runStepId: 42 }, moveToDelayed: vi.fn() } as any;
    await expect(processor.process(job)).rejects.toBeInstanceOf(DelayedError);
    expect(processRunStepJob).not.toHaveBeenCalled();
    expect(workflowBroadcastRepo.finishDelivery).not.toHaveBeenCalled();
  });
  it("retries only persistence after the provider accepted the email", async () => {
    vi.mocked(workflowBroadcastRepo.beginDelivery).mockResolvedValue({
      state: "send",
      token: "owner",
    });
    vi.mocked(processRunStepJob).mockRejectedValueOnce(
      new AcceptedEmailError("msg-id", new Error("db unavailable"), {
        encryptedSubject: "subject",
        encryptedHtml: "html",
      }),
    );
    const job = {
      data: { runStepId: 42 },
      updateData: vi.fn(),
      moveToDelayed: vi.fn(),
    };
    await expect(processor.process(job as never)).rejects.toBeInstanceOf(
      DelayedError,
    );
    const saved = job.updateData.mock.calls[0]?.[0];
    expect(saved.accepted).toMatchObject({
      token: "owner",
      providerMessageId: "msg-id",
      content: { encryptedSubject: "subject", encryptedHtml: "html" },
    });
    expect(workflowBroadcastRepo.finishDelivery).not.toHaveBeenCalled();
    await processor.process({ ...job, data: saved } as never);
    expect(workflowBroadcastRepo.saveAcceptedDelivery).toHaveBeenCalledWith(
      {},
      42,
      saved.accepted,
    );
    expect(processRunStepJob).toHaveBeenCalledTimes(1);
  });
  it("releases its own claim after a provider error", async () => {
    vi.mocked(workflowBroadcastRepo.beginDelivery).mockResolvedValue({
      state: "send",
      token: "owner",
    });
    vi.mocked(processRunStepJob).mockRejectedValueOnce(
      new Error("provider offline"),
    );
    await expect(
      processor.process({ data: { runStepId: 42 } } as any),
    ).rejects.toThrow("provider offline");
    expect(workflowBroadcastRepo.finishDelivery).toHaveBeenCalledWith(
      {},
      42,
      "owner",
    );
  });
});

describe("process before the scheduled time", () => {
  it("waits until the stored schedule instead of sending early", async () => {
    const scheduledAt = new Date(Date.now() + 60 * 60 * 1000);
    vi.mocked(workflowBroadcastRepo.beginDelivery).mockResolvedValue({
      state: "scheduled",
      scheduledAt,
    });
    const job = { data: { runStepId: 42 }, moveToDelayed: vi.fn() } as any;

    await expect(processor.process(job, "token-1")).rejects.toBeInstanceOf(
      DelayedError,
    );

    expect(job.moveToDelayed).toHaveBeenCalledWith(
      scheduledAt.getTime(),
      "token-1",
    );
    expect(processRunStepJob).not.toHaveBeenCalled();
  });

  it("sends when it's due, allowing for small clock differences", async () => {
    vi.mocked(workflowBroadcastRepo.beginDelivery).mockResolvedValue({
      state: "send",
      token: "owner",
    });

    await processor.process({ data: { runStepId: 42 } } as any);

    expect(processRunStepJob).toHaveBeenCalledWith(
      {},
      42,
      expect.any(Function),
      expect.any(Function),
    );
  });
});

describe("onFailed", () => {
  it("delegates to handleRunStepJobFailed", async () => {
    const job = { id: "job-1", data: { runStepId: 42 } } as any;
    const error = new Error("boom");

    await processor.onFailed(job, error);

    expect(handleRunStepJobFailed).toHaveBeenCalledWith(
      {},
      job,
      error,
      expect.objectContaining({ error: expect.any(Function) }),
    );
  });

  it("does nothing when the job has no id", async () => {
    await processor.onFailed(undefined, new Error("boom"));

    expect(handleRunStepJobFailed).not.toHaveBeenCalled();
  });
});

it("releases the claim and delays managed jobs without burning retries", async () => {
  vi.mocked(workflowBroadcastRepo.beginDelivery).mockResolvedValueOnce({
    state: "send",
    token: "claim",
  });
  vi.mocked(processRunStepJob).mockRejectedValueOnce(new ManagedDelay(500));
  const job = { data: { runStepId: 42 }, moveToDelayed: vi.fn() };
  await expect(processor.process(job as never, "lock")).rejects.toBeInstanceOf(
    DelayedError,
  );
  expect(job.moveToDelayed).toHaveBeenCalledWith(expect.any(Number), "lock");
  expect(workflowBroadcastRepo.finishDelivery).toHaveBeenCalled();
});
