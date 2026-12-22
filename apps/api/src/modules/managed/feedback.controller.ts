import type { RawBodyRequest } from "@nestjs/common";
import type { Request } from "express";
import {
  BadRequestException,
  Controller,
  HttpCode,
  Post,
  Req,
  UnauthorizedException,
} from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";
import { seconds, Throttle } from "@nestjs/throttler";
import { z } from "zod";

import { createDrizzleClient } from "@subscriber.dev/db/client";
import * as managed from "@subscriber.dev/db/repository/managedSending.repo";

import {
  CertificateUnavailable,
  sesBounceEvents,
  verifySnsMessage,
} from "../integrations/providers/ses.provider.js";
import { feedbackConfig, unavailable } from "./managedSes.js";

const envelope = z.object({
  Type: z.enum(["SubscriptionConfirmation", "Notification"]),
  Message: z.string(),
  TopicArn: z.string(),
  Timestamp: z.string(),
  MessageId: z.string(),
  Signature: z.string(),
  SignatureVersion: z.string(),
  SigningCertURL: z.string(),
  Token: z.string().optional(),
  SubscribeURL: z.string().optional(),
  Subject: z.string().optional(),
});
const eventSchema = z.object({
  eventType: z.enum(["Bounce", "Complaint"]),
  mail: z.object({
    messageId: z.string(),
    tags: z.object({ managed_delivery: z.array(z.string()).length(1) }),
  }),
  bounce: z
    .object({ bounceType: z.string(), timestamp: z.string().optional() })
    .optional(),
  complaint: z
    .object({
      complaintFeedbackType: z.string().optional(),
      timestamp: z.string().optional(),
    })
    .optional(),
});
@ApiExcludeController()
@Throttle({ ip: { limit: 100, ttl: seconds(1) } })
@Controller("managed-feedback")
export class ManagedFeedbackController {
  @Post()
  @HttpCode(204)
  async receive(@Req() req: RawBodyRequest<Request>) {
    const client = feedbackConfig();
    let body;
    try {
      body = envelope.parse(JSON.parse(req.rawBody?.toString("utf8") ?? ""));
    } catch {
      throw new BadRequestException();
    }
    if (
      body.TopicArn !== client.topic ||
      !body.SigningCertURL.startsWith(
        "https://sns." + client.region + ".amazonaws.com/",
      )
    )
      throw new UnauthorizedException();
    try {
      await verifySnsMessage(body);
    } catch (error) {
      if (error instanceof CertificateUnavailable) throw unavailable();
      throw new UnauthorizedException();
    }
    if (body.Type === "SubscriptionConfirmation") {
      if (
        !body.SubscribeURL?.startsWith(
          "https://sns." + client.region + ".amazonaws.com/",
        )
      )
        throw new BadRequestException();
      const url = new URL(body.SubscribeURL);
      if (
        url.searchParams.get("Action") !== "ConfirmSubscription" ||
        url.searchParams.get("TopicArn") !== client.topic ||
        url.searchParams.get("Token") !== body.Token
      )
        throw new BadRequestException();
      const res = await fetch(url, {
        signal: AbortSignal.timeout(10000),
        redirect: "error",
      });
      if (!res.ok) throw unavailable();
      return;
    }
    let event;
    try {
      event = eventSchema.parse(JSON.parse(body.Message));
    } catch {
      throw new BadRequestException();
    }
    const bounce = sesBounceEvents(event).at(0);
    const ref = event.mail.tags.managed_delivery[0];
    if (!bounce || !ref) return;
    const result = await managed.feedback(
      createDrizzleClient(),
      ref,
      bounce.providerMessageId,
      event.eventType === "Complaint" ? "complaint" : bounce.bounceType,
      bounce.reason,
    );
    if (result === "retry") throw unavailable();
  }
}
