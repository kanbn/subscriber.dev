import type { RawBodyRequest } from "@nestjs/common";
import type { Request } from "express";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import * as repo from "@subscriber.dev/db/repository/managedSending.repo";

import {
  CertificateUnavailable,
  verifySnsMessage,
} from "../../integrations/providers/ses.provider.js";
import { ManagedFeedbackController } from "../feedback.controller.js";
import { hasManagedCredentials, managedClient } from "../managedSes.js";

vi.mock("@subscriber.dev/db/client", () => ({
  createDrizzleClient: () => ({}),
}));
vi.mock("@subscriber.dev/db/repository/managedSending.repo", () => ({
  feedback: vi.fn(),
}));
vi.mock(
  "../../integrations/providers/ses.provider.js",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    verifySnsMessage: vi.fn(),
  }),
);
const topic = "arn:aws:sns:us-east-1:123456789012:feedback";
const controller = new ManagedFeedbackController();
beforeEach(() => {
  vi.stubEnv("MANAGED_SES_TOPIC_ARN", topic);
  vi.stubEnv("MANAGED_SES_ACCESS_KEY_ID", undefined);
  vi.stubEnv("MANAGED_SES_SECRET_ACCESS_KEY", undefined);
  vi.mocked(verifySnsMessage).mockResolvedValue(undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});
function request(extra: Record<string, string> = {}) {
  const body = {
    Type: "Notification",
    MessageId: "sns",
    TopicArn: topic,
    Timestamp: new Date().toISOString(),
    SigningCertURL:
      "https://sns.us-east-1.amazonaws.com/SimpleNotificationService.pem",
    Signature: "test",
    SignatureVersion: "2",
    Message: JSON.stringify({
      eventType: "Complaint",
      mail: { messageId: "receipt", tags: { managed_delivery: ["ref"] } },
    }),
    ...extra,
  };
  return {
    rawBody: Buffer.from(JSON.stringify(body)),
  } as RawBodyRequest<Request>;
}
it("only handles SNS notifications from the configured topic with a verified signature", async () => {
  await expect(
    controller.receive(request({ TopicArn: topic + "2" })),
  ).rejects.toThrow();
  expect(verifySnsMessage).not.toHaveBeenCalled();
  vi.mocked(verifySnsMessage).mockRejectedValueOnce(new Error("invalid"));
  await expect(controller.receive(request())).rejects.toThrow();
  expect(repo.feedback).not.toHaveBeenCalled();
});
it("correlates complaints to delivery tags and requests a retry for early feedback", async () => {
  vi.mocked(repo.feedback).mockResolvedValueOnce("retry");
  await expect(controller.receive(request())).rejects.toThrow(/unavailable/);
  expect(repo.feedback).toHaveBeenCalledWith(
    {},
    "ref",
    "receipt",
    "complaint",
    "Marked as spam",
  );
});

it("requests SNS retry when the certificate fetch fails", async () => {
  vi.mocked(verifySnsMessage).mockRejectedValueOnce(
    new CertificateUnavailable(),
  );
  await expect(controller.receive(request())).rejects.toMatchObject({
    status: 503,
  });
  expect(repo.feedback).not.toHaveBeenCalled();
});

it("confirms a signed subscription without granting send access", async () => {
  expect(hasManagedCredentials()).toBe(false);
  expect(() => managedClient()).toThrow(/unavailable/);
  const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
  vi.stubGlobal("fetch", fetch);
  const SubscribeURL =
    "https://sns.us-east-1.amazonaws.com/?Action=ConfirmSubscription&TopicArn=" +
    encodeURIComponent(topic) +
    "&Token=ok";
  await controller.receive(
    request({ Type: "SubscriptionConfirmation", SubscribeURL, Token: "ok" }),
  );
  expect(verifySnsMessage).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledWith(
    new URL(SubscribeURL),
    expect.objectContaining({ redirect: "error" }),
  );
});
it("fails closed when no feedback topic is configured", async () => {
  vi.stubEnv("MANAGED_SES_TOPIC_ARN", undefined);
  await expect(controller.receive(request())).rejects.toMatchObject({
    status: 503,
  });
  expect(verifySnsMessage).not.toHaveBeenCalled();
});
