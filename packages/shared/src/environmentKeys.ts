export const ENVIRONMENT_KEY_SCOPES = {
  "workflows:trigger": "Trigger workflows",
  "workflows:read": "List workflows, their runs and trigger sources",
  "workflows:write": "Create, duplicate, update and delete workflows",
  "broadcasts:read": "Read broadcasts and preview content and audience counts",
  "broadcasts:write":
    "Create, edit, delete, send, pause, resume and cancel broadcasts",
  "subscribers:read": "Read subscribers, tags and broadcast recipient lists",
  "subscribers:write":
    "Create, update and delete subscribers, manage tags and update preferences",
  "subscribers:activity": "Read subscriber activity and email subjects",
  "emails:read": "Read rendered copies of sent emails",
  "emails:test": "Preview emails and send test emails",
  "integrations:read": "List email providers and other integrations",
  "integrations:write":
    "Connect, update and remove integrations and set the primary provider",
  "uploads:write": "Upload images and create thumbnails from video links",
  "events:read": "List inbound events",
  "logs:read": "Read API request logs",
  "analytics:read": "Read analytics and the setup checklist",
  "billing:read": "Read the workspace's plan and usage",
} as const;

export type EnvironmentKeyScope = keyof typeof ENVIRONMENT_KEY_SCOPES;

export const ALL_ENVIRONMENT_KEY_SCOPES = Object.keys(
  ENVIRONMENT_KEY_SCOPES,
) as EnvironmentKeyScope[];

export const ENVIRONMENT_KEY_PRESETS = {
  limited: ["workflows:trigger", "subscribers:write"],
  full: ALL_ENVIRONMENT_KEY_SCOPES,
} as const satisfies Record<string, readonly EnvironmentKeyScope[]>;
