import { BadRequestException, Logger } from "@nestjs/common";
import { z } from "zod";

import type { dbClient } from "@subscriber.dev/db/client";
import * as managed from "@subscriber.dev/db/repository/managedSending.repo";

import type { OutboundEmail } from "../integrations/providers/types.js";
import { sesPayload } from "../integrations/providers/ses.provider.js";
import { managedClient, tenant, unavailable } from "./managedSes.js";

export class ManagedDelay extends Error {
  constructor(readonly delayMs: number) {
    super("Managed sending rate reached");
  }
}
export class ManagedSuppression extends BadRequestException {}
export const senderName = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[^<>\r\n,;"]+$/);
export async function sendManaged(
  db: dbClient,
  env: number,
  message: OutboundEmail,
  context?:
    | { runStepId: number; unsubscribeUrl: string | null }
    | { testRecipient?: string },
) {
  if (!context) throw unavailable();
  if ("runStepId" in context) {
    if (
      !message.headers?.["List-Unsubscribe"] ||
      !context.unsubscribeUrl?.startsWith("https://")
    )
      throw unavailable();
  } else if (
    message.to.toLowerCase() !== context.testRecipient?.toLowerCase()
  ) {
    throw new BadRequestException(
      "Managed test emails can only go to your verified account address.",
    );
  }
  if (
    !z.email().safeParse(message.to).success ||
    (message.fromName && !senderName.safeParse(message.fromName).success) ||
    (message.replyTo && !z.email().safeParse(message.replyTo).success)
  )
    throw new BadRequestException("Check the email addresses and sender name.");
  const client = managedClient();
  const recipient = managed.recipientKey(message.to);
  const step = "runStepId" in context ? context.runStepId : undefined;
  const reservation = await managed.reserve(
    db,
    env,
    recipient,
    client.rate,
    step,
  );
  if (typeof reservation === "number") {
    if (step !== undefined) throw new ManagedDelay(reservation);
    throw new BadRequestException(
      "Managed sending is busy. Retry this test shortly.",
    );
  }
  if (typeof reservation === "string") {
    if (reservation === "suppressed" || reservation === "consent")
      throw new ManagedSuppression(
        "Recipient suppressed or no longer opted in.",
      );
    if (reservation === "limit")
      throw new BadRequestException(
        "Managed sending allowance reached. Contact support.",
      );
    throw unavailable();
  }
  const { reference, domain, fromEmail } = reservation;
  const name = tenant(domain.publicId);
  const payload = sesPayload(
    {
      region: client.region,
      fromEmail,
      fromName: domain.fromName ?? undefined,
      replyTo: domain.replyTo ?? undefined,
      configurationSetName: name,
    },
    message,
  );
  // Never retry an ambiguous provider result. Only definitive rejections release the allowance.
  const response = await client
    .request("/outbound-emails", {
      ...payload,
      TenantName: name,
      EmailTags: [{ Name: "managed_delivery", Value: reference }],
    })
    .catch(() => {
      throw unavailable();
    });
  if (!response.ok) {
    if (
      response.status >= 400 &&
      response.status < 500 &&
      response.status !== 408
    )
      await managed.complete(db, reference, { rejectedAt: new Date() });
    throw unavailable();
  }
  const result = (await response.json().catch(() => null)) as {
    MessageId?: string;
  } | null;
  if (!result?.MessageId) throw unavailable();
  await managed
    .complete(db, reference, { messageId: result.MessageId })
    .catch(() =>
      Logger.error("Could not persist managed delivery receipt " + reference),
    );
  return result.MessageId;
}
