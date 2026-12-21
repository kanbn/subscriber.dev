import { createZodDto } from "nestjs-zod";
import { z } from "zod";

const delayMsSchema = z.coerce
  .number()
  .int()
  .min(0)
  .default(0)
  .describe(
    "Milliseconds to wait after the previous step (or after trigger, for the first step) before sending this step.",
  );

export const emailLayouts = ["default", "none"] as const;
export type EmailLayout = (typeof emailLayouts)[number];

const emailLayoutSchema = z
  .enum(emailLayouts)
  .default("default")
  .describe(
    '"default" wraps the body in a centred, readable layout (system font stack, 600px width, unsubscribe footer). "none" sends the body as-is, for bringing your own full HTML template. A body that is already a full HTML document (has <html> or <body>) is always sent as-is.',
  );

export const emailPreviewTextSchema = z
  .string()
  .max(255)
  .optional()
  .describe(
    "Short summary inboxes show next to the subject. Supports Liquid. Only used with the default layout.",
  );

export const emailFromNameSchema = z
  .string()
  .max(255)
  .optional()
  .describe(
    'Sender name for every email in this workflow, e.g. "Jane from Acme". Defaults to the email integration\'s fromName. The from address always comes from the integration.',
  );

export const emailReplyToSchema = z
  .email()
  .optional()
  .describe(
    "Where replies to this workflow's emails go. Defaults to the email integration's replyTo, or the from address.",
  );

export const workflowEmailSettingsSchema = z
  .object({ fromName: emailFromNameSchema, replyTo: emailReplyToSchema })
  .describe(
    "Email settings for every email in this workflow. Leave a field out to use the email integration's.",
  );

export const workflowChannelsSchema = z
  .object({ email: workflowEmailSettingsSchema.optional() })
  .describe(
    "Settings for each channel this workflow sends on. Channel-specific, so the workflow itself stays channel-neutral.",
  );

const EmailWorkflowStepSchema = z.object({
  type: z.literal("email"),
  delayMs: delayMsSchema,
  subject: z.string().max(500),
  body: z
    .string()
    .describe(
      'HTML (or plain text) email body, rendered as a Liquid template (https://liquidjs.com). Supports {{ subscriber.firstName }} etc. interpolation from subscriber fields and custom attributes (an attribute called company is {{ subscriber.company }}), and trigger payload fields at the top level (payload {"plan": "pro"} is {{ plan }}), plus {{unsubscribeUrl}} for this subscriber\'s unsubscribe link. Values are HTML-escaped; use {{ value | raw }} to insert trusted HTML. Also supports {% if %}/{% else %}/{% endif %} conditionals, e.g. {% if subscriber.firstName %}Hey {{ subscriber.firstName }}{% else %}Hey there{% endif %}. With the default layout, write just the content (<p>, <h1>, <h2>, <a>, <ul>, <img>, <hr>, <blockquote>…) — fonts, spacing and the centred column are applied for you. Add class="button" to a link to render it as a call-to-action button.',
    ),
  layout: emailLayoutSchema,
  listId: z.string().min(1).optional(),
  previewText: emailPreviewTextSchema,
});

const WebhookWorkflowStepSchema = z.object({
  type: z.literal("webhook"),
  delayMs: delayMsSchema,
  url: z
    .string()
    .refine(
      (u) => !u || (u.startsWith("https://") && URL.canParse(u)),
      "Enter an HTTPS URL or leave it empty for drafts",
    )
    .describe(
      "Destination URL the JSON payload is POSTed to. When updating, pass back the redacted URL from the workflow (e.g. https://discord.com/***abcd) to keep the stored one; don't ask the user for it again.",
    ),
  body: z
    .string()
    .describe(
      'JSON payload template, rendered via Liquid (https://liquidjs.com) then POSTed as-is with Content-Type: application/json. e.g. {"content": "{{ subscriber.email | json }} just signed up!"} for a Discord webhook. Use the `json` filter around interpolated values to keep the result valid JSON.',
    ),
});

export const WorkflowStepSchema = z.discriminatedUnion("type", [
  EmailWorkflowStepSchema,
  WebhookWorkflowStepSchema,
]);

export const WorkflowTriggerSchema = z.object({
  source: z
    .string()
    .min(1)
    .describe('Connected integration that fires the trigger, e.g. "stripe".'),
  event: z
    .string()
    .min(1)
    .max(255)
    .describe(
      'One of the source\'s events (see list_trigger_sources), e.g. "trial_started", or a raw event type such as "checkout.session.completed".',
    ),
});

export const workflowTriggersSchema = z
  .array(WorkflowTriggerSchema)
  .max(50)
  .describe(
    "Events from connected integrations that start this workflow for the person they're about. Automation workflows only; the integration must be connected first.",
  );

export const workflowExitConditionsSchema = z
  .array(WorkflowTriggerSchema)
  .max(50)
  .describe(
    "Events from connected integrations that stop this workflow for the person they're about: their active runs are cancelled and unsent steps never send. Checked before triggers, so an event in both restarts the workflow. Automation workflows only; the integration must be connected first.",
  );

const WorkflowTriggerResponseSchema = WorkflowTriggerSchema.extend({
  label: z.string().describe("Human-readable name of the event."),
  active: z
    .boolean()
    .describe(
      "False while the source's integration is disconnected; it resumes once it's reconnected.",
    ),
});

export const CreateWorkflowSchema = z.object({
  key: z
    .string()
    .min(1)
    .max(255)
    .optional()
    .describe(
      'Unique trigger key within the environment, e.g. "user-signup". Defaults to workflow-<publicId> when omitted.',
    ),
  name: z.string().min(1).max(255),
  status: z
    .enum(["active", "paused", "draft"])
    .optional()
    .describe(
      "Defaults to active. Draft workflows may have incomplete steps and cannot run.",
    ),
  description: z.string().max(2000).optional(),
  type: z.literal("automation").default("automation"),
  channels: workflowChannelsSchema.optional(),
  steps: z
    .array(WorkflowStepSchema)
    .max(50)
    .describe("At least one complete step is required unless status is draft."),
  triggers: workflowTriggersSchema.optional(),
  exitConditions: workflowExitConditionsSchema.optional(),
});

export const WorkflowStepResponseSchema = z.object({
  publicId: z.string(),
  stepOrder: z.number(),
  type: z.string(),
  delayMs: z.number(),
  subject: z.string().optional(),
  body: z.string().optional(),
  layout: z
    .enum(emailLayouts)
    .optional()
    .describe(
      'Email steps only. Steps saved before layouts existed have no value and use "default".',
    ),
  listId: z.string().optional(),
  previewText: z.string().optional().describe("Email steps only."),
  url: z
    .string()
    .optional()
    .describe(
      "Webhook URL, redacted to origin + last 4 characters since it usually contains a secret. Sending the redacted value back in an update keeps the stored URL.",
    ),
});

export const WorkflowSchema = z.object({
  publicId: z.string(),
  key: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  status: z.enum(["active", "paused", "draft"]),
  draftRevision: z
    .number()
    .int()
    .optional()
    .describe(
      "Current draft revision. Required when editing or activating a draft.",
    ),
  type: z.enum(["automation", "broadcast"]),
  channels: z
    .object({
      email: z
        .object({
          fromName: z.string().optional(),
          replyTo: z.string().optional(),
        })
        .optional(),
    })
    .describe("Settings for each channel this workflow sends on."),
  steps: z.array(WorkflowStepResponseSchema),
  triggers: z.array(WorkflowTriggerResponseSchema),
  exitConditions: z.array(WorkflowTriggerResponseSchema),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  editUrl: z
    .string()
    .optional()
    .describe(
      "Link to edit this workflow's emails in the web editor. Share it when someone wants to tweak the copy or preview an email.",
    ),
});

export const WorkflowDetailResponseSchema = WorkflowSchema.extend({
  sentCount: z.number(),
  failedCount: z.number(),
  skippedCount: z.number(),
  pendingCount: z.number(),
  bouncedCount: z.number(),
  hardBounceCount: z.number(),
  softBounceCount: z.number(),
  successRate: z.number().nullable(),
});

export class CreateWorkflowDto extends createZodDto(CreateWorkflowSchema) {}
export class WorkflowResponseDto extends createZodDto(WorkflowSchema) {}
export class WorkflowDetailResponseDto extends createZodDto(
  WorkflowDetailResponseSchema,
) {}
