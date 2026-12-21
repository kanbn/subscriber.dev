import { convert } from "html-to-text";

import type { dbClient } from "@subscriber.dev/db/client";
import type {
  SentEmailContent,
  WorkflowChannels,
} from "@subscriber.dev/db/schema";
import * as environmentIntegrationsRepo from "@subscriber.dev/db/repository/environmentIntegrations.repo";
import { eligible } from "@subscriber.dev/db/repository/list.repo";
import * as setupRepo from "@subscriber.dev/db/repository/setup.repo";
import * as subscriberRepo from "@subscriber.dev/db/repository/subscriber.repo";
import * as workflowRunRepo from "@subscriber.dev/db/repository/workflowRun.repo";
import * as workspaceRepo from "@subscriber.dev/db/repository/workspace.repo";
import {
  appendEmailFooter,
  formatPostalAddress,
  hasUnsubscribeLink,
  poweredByUrl,
  prepareBrandedBody,
  renderSubscriberEmail,
} from "@subscriber.dev/email";
import {
  createEmailUnsubscribeLink,
  createOneClickUnsubscribeUrl,
} from "@subscriber.dev/shared/utils";

import type { IntegrationProvider } from "../integrations/providers/types.js";
import type { EmailLayout } from "./dto/create-workflow.dto.js";
import { decrypt, encrypt } from "../../common/encryption.js";
import { track } from "../../posthog.js";
import { INTEGRATION_PROVIDERS } from "../integrations/providers/index.js";
import { ManagedSuppression, sendManaged } from "../managed/delivery.js";
import { renderTemplate } from "./workflow.template.js";

interface RunStepForSend {
  id: number;
  configSnapshot: Record<string, unknown>;
}

interface SubscriberForSend {
  id: number;
  environmentId: number;
  publicId: string;
  email: string | null;
}

function isFullHtmlDocument(html: string): boolean {
  return /<(html|body)[\s>]/i.test(html);
}

async function buildListUnsubscribeHeaders(
  subscriber: SubscriberForSend,
  listId?: string,
): Promise<Record<string, string> | undefined> {
  const oneClickUrl = await createOneClickUnsubscribeUrl(
    subscriber.environmentId,
    subscriber.publicId,
    ...(listId ? [listId] : []),
  );
  if (!oneClickUrl?.startsWith("https://")) return undefined;

  return {
    "List-Unsubscribe": `<${oneClickUrl}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };
}

export class AcceptedEmailError extends Error {
  constructor(
    readonly providerMessageId: string | undefined,
    cause: unknown,
    readonly content?: SentEmailContent,
    readonly workflowToken?: string,
  ) {
    super("Provider accepted email but its status could not be saved", {
      cause,
    });
  }
}

export async function sendEmailStep(
  db: dbClient,
  runStep: RunStepForSend,
  subscriber: SubscriberForSend,
  baseContext: Record<string, unknown>,
  workflow?: { channels: WorkflowChannels | null } | null,
  poweredBy = false,
  broadcast = false,
): Promise<void> {
  const preferences = await subscriberRepo.getLatestPreferences(
    db,
    subscriber.id,
  );
  if (preferences && !preferences.email) {
    await workflowRunRepo.updateRunStepStatus(
      db,
      runStep.id,
      "skipped",
      "Subscriber opted out of email",
    );
    return;
  }
  if (!subscriber.email) {
    await workflowRunRepo.updateRunStepStatus(
      db,
      runStep.id,
      "skipped",
      "Subscriber has no email address",
    );
    return;
  }

  const listId =
    typeof runStep.configSnapshot.listId === "string"
      ? runStep.configSnapshot.listId
      : undefined;
  const stepConfig = runStep.configSnapshot as {
    subject: string;
    body: string;
    layout?: EmailLayout;
    previewText?: string;
  };
  const unsubscribeUrl = await createEmailUnsubscribeLink(
    subscriber.environmentId,
    subscriber.publicId,
    ...(listId ? [listId] : []),
  );
  const email = await renderEmail(stepConfig, baseContext, unsubscribeUrl, {
    poweredBy,
    ...(await workspaceRepo.getFooterForEnvironment(
      db,
      subscriber.environmentId,
    )),
  });
  const headers = await buildListUnsubscribeHeaders(subscriber, listId);
  if (
    listId &&
    (runStep.configSnapshot.blockListEmail === true ||
      !preferences?.email ||
      !(await eligible(
        db,
        subscriber.environmentId,
        listId,
        subscriber.id,
        typeof runStep.configSnapshot.listRevision === "string"
          ? runStep.configSnapshot.listRevision
          : undefined,
      )))
  ) {
    await workflowRunRepo.updateRunStepStatus(
      db,
      runStep.id,
      "skipped",
      "Subscriber is not subscribed to this list",
    );
    return;
  }
  // Prepare before provider acceptance so encryption failure cannot cause a resend.
  const content = {
    encryptedRecipient: encrypt(JSON.stringify(subscriber.email)),
    encryptedSubject: encrypt(JSON.stringify(email.subject)),
    encryptedHtml: encrypt(JSON.stringify(email.html)),
  };

  try {
    const first = !(await setupRepo.hasSentEmail(db, subscriber.environmentId));
    // Broadcast workers already own a claim from beginDelivery.
    const token = broadcast
      ? undefined
      : await workflowRunRepo.claimWorkflowEmail(db, runStep.id);
    if (token === null) return;
    let providerMessageId: string | undefined;
    try {
      providerMessageId = await sendWithIntegrations(
        db,
        subscriber.environmentId,
        {
          to: subscriber.email,
          ...email,
          headers,
          fromName: workflow?.channels?.email?.fromName,
          replyTo: workflow?.channels?.email?.replyTo,
        },
        { runStepId: runStep.id, unsubscribeUrl },
      );
    } catch (error) {
      if (token)
        await workflowRunRepo.releaseWorkflowEmail(db, runStep.id, token);
      throw error;
    }
    try {
      await workflowRunRepo.recordSentEmail(
        db,
        runStep.id,
        providerMessageId,
        content,
        new Date(),
        token,
      );
    } catch (error) {
      throw new AcceptedEmailError(providerMessageId, error, content, token);
    }
    if (first) {
      const owner = await workspaceRepo.getOwnerForEnvironment(
        db,
        subscriber.environmentId,
      );
      if (owner) track("first_email_sent", { via: "workflow", ...owner });
    }
  } catch (error) {
    if (error instanceof ManagedSuppression) {
      await workflowRunRepo.updateRunStepStatus(
        db,
        runStep.id,
        "skipped",
        error.message,
      );
      return;
    }
    if (!(error instanceof NoEmailIntegrationError)) throw error;
    await workflowRunRepo.updateRunStepStatus(
      db,
      runStep.id,
      "failed",
      error.message,
    );
  }
}

export interface EmailContent {
  subject: string;
  body: string;
  layout?: EmailLayout;
  previewText?: string;
}

export interface EmailFooter {
  poweredBy?: boolean;
  postalAddress?: string | null;
  /** Workspace publicId, sent as utm_campaign on the Powered by link. */
  sender?: string | null;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export async function renderEmail(
  content: EmailContent,
  baseContext: Record<string, unknown>,
  unsubscribeUrl: string | null | undefined,
  { poweredBy = false, postalAddress, sender }: EmailFooter = {},
): Promise<{ subject: string; html: string; text: string }> {
  const context = { ...baseContext, unsubscribeUrl };
  const subject = await renderTemplate(content.subject, context);
  const interpolatedBody = await renderTemplate(content.body, context, {
    html: true,
  });
  const address = formatPostalAddress(postalAddress);
  const fullDocument = isFullHtmlDocument(interpolatedBody);
  const bodyHtml = poweredBy
    ? prepareBrandedBody(interpolatedBody)
    : interpolatedBody;
  const footerUnsubscribeUrl =
    unsubscribeUrl &&
    !(
      content.body.includes("unsubscribeUrl") &&
      hasUnsubscribeLink(bodyHtml, unsubscribeUrl)
    )
      ? unsubscribeUrl
      : undefined;
  const footer = [
    footerUnsubscribeUrl
      ? `<p style="font-size:12px;color:#666;">Don't want these emails? <a href="${escapeHtml(footerUnsubscribeUrl)}">Unsubscribe</a></p>`
      : "",
    address
      ? `<p style="font-size:12px;color:#666;">${escapeHtml(address)}</p>`
      : "",
    poweredBy
      ? `<p style="font-size:12px;color:#666;">Powered by <a href="${escapeHtml(poweredByUrl(sender))}">subscriber.dev</a></p>`
      : "",
  ].join("");
  const useLayout = content.layout !== "none" && !fullDocument;
  const html = useLayout
    ? await renderSubscriberEmail({
        bodyHtml,
        previewText: content.previewText
          ? await renderTemplate(content.previewText, context)
          : undefined,
        unsubscribeUrl: footerUnsubscribeUrl,
        postalAddress,
        poweredBy,
        sender,
      })
    : appendEmailFooter(bodyHtml, footer, { fullDocument, poweredBy });
  const text = [bodyHtml, footer]
    .map((part) => convert(part, { wordwrap: false }))
    .filter(Boolean)
    .join("\n\n");
  return {
    subject,
    html,
    text:
      unsubscribeUrl && !text.includes(unsubscribeUrl)
        ? text + "\n\nUnsubscribe: " + unsubscribeUrl
        : text,
  };
}

export class NoEmailIntegrationError extends Error {
  constructor() {
    super("No email integration configured for this environment");
  }
}

export async function sendWithIntegrations(
  db: dbClient,
  environmentId: number,
  message: {
    to: string;
    subject: string;
    html: string;
    text: string;
    headers?: Record<string, string>;
    fromName?: string;
    replyTo?: string;
  },
  context?:
    | { runStepId: number; unsubscribeUrl: string | null }
    | { testRecipient?: string },
): Promise<string | undefined> {
  const integrations = await environmentIntegrationsRepo.listByEnvironment(
    db,
    environmentId,
  );
  if (integrations.some((i) => i.type === "managed"))
    return sendManaged(db, environmentId, message, context);
  const candidates = integrations.filter((i) =>
    Object.hasOwn(INTEGRATION_PROVIDERS, i.type),
  );
  if (candidates.length === 0) throw new NoEmailIntegrationError();

  let lastError: unknown;
  for (const integration of candidates) {
    const provider: IntegrationProvider =
      INTEGRATION_PROVIDERS[integration.type];
    try {
      if (!integration.encryptedSecret)
        throw new Error("Missing email provider credentials");
      const providerConfig = provider.configSchema.parse(integration.config);
      const providerSecret = provider.secretSchema.parse(
        JSON.parse(decrypt(integration.encryptedSecret)),
      );
      const result = await provider.send(
        providerConfig,
        providerSecret,
        message,
      );
      return result.providerMessageId;
    } catch (error) {
      // Try the next integration in priority order before giving up.
      lastError = error;
    }
  }
  throw lastError;
}
