import type { ListIntegrationsResponseDto } from "@subscriber.dev/api-client/hooks";

export type Integration = ListIntegrationsResponseDto["integrations"][number];

export const names = {
  resend: "Resend",
  postmark: "Postmark",
  ses: "Amazon SES",
  cloudflare: "Cloudflare Email",
  smtp: "SMTP",
  stripe: "Stripe",
};
export type Provider = keyof typeof names;

export interface Field {
  name: string;
  label: string;
  kind?: "password" | "email" | "number" | "checkbox";
  optional?: boolean;
  placeholder?: string;
}

export const sender: Field[] = [
  {
    name: "fromEmail",
    label: "From email",
    kind: "email",
    placeholder: "hello@example.com",
  },
  { name: "fromName", label: "From name", optional: true },
  { name: "replyTo", label: "Reply to", kind: "email", optional: true },
];

const signingSecret: Field = {
  name: "webhookSecret",
  label: "Webhook signing secret",
  kind: "password",
  optional: true,
  placeholder: "whsec_…",
};

export const fields: Record<Provider, Field[]> = {
  resend: [
    { name: "apiKey", label: "API key", kind: "password", placeholder: "re_…" },
    signingSecret,
  ],
  postmark: [
    { name: "serverToken", label: "Server API token", kind: "password" },
    {
      name: "messageStream",
      label: "Message stream",
      optional: true,
      placeholder: "outbound",
    },
  ],
  ses: [
    { name: "region", label: "AWS region", placeholder: "us-east-1" },
    { name: "accessKeyId", label: "Access key ID", kind: "password" },
    { name: "secretAccessKey", label: "Secret access key", kind: "password" },
    {
      name: "configurationSetName",
      label: "Configuration set",
      optional: true,
    },
  ],
  cloudflare: [
    { name: "accountId", label: "Account ID" },
    { name: "apiToken", label: "API token", kind: "password" },
    { name: "zoneId", label: "Zone ID", optional: true },
  ],
  smtp: [
    { name: "host", label: "Host", placeholder: "smtp.example.com" },
    { name: "port", label: "Port", kind: "number" },
    {
      name: "secure",
      label: "Use implicit TLS (usually port 465)",
      kind: "checkbox",
    },
    { name: "user", label: "Username", kind: "password" },
    { name: "password", label: "Password", kind: "password" },
  ],
  stripe: [
    {
      name: "apiKey",
      label: "Restricted API key",
      kind: "password",
      placeholder: "rk_…",
    },
    signingSecret,
  ],
};

// Send the full public configuration but omit blank secrets to preserve stored credentials.
export function configuration(type: Provider, form: FormData) {
  const body: Record<string, unknown> = {};
  for (const { name, kind } of [
    ...fields[type],
    ...(type === "stripe" ? [] : sender),
  ]) {
    const value = form.get(name);
    if (kind === "checkbox") body[name] = form.has(name);
    else if (typeof value === "string" && value) {
      body[name] =
        kind === "number"
          ? Number(value)
          : kind === "password"
            ? value
            : value.trim();
    }
  }
  return body;
}
