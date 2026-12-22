import { resolveCname, resolveMx, resolveTxt } from "node:dns/promises";
import { setTimeout as pause } from "node:timers/promises";
import { ServiceUnavailableException } from "@nestjs/common";
import { AwsClient } from "aws4fetch";
import { z } from "zod";

import type { SendingRecord } from "@subscriber.dev/db/schema";
import { createDrizzleClient } from "@subscriber.dev/db/client";
import * as managed from "@subscriber.dev/db/repository/managedSending.repo";

export const domainSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(240)
  .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/);
const feedbackSettings = z.object({
  MANAGED_SES_TOPIC_ARN: z
    .string()
    .regex(/^arn:aws:sns:[a-z]{2}-[a-z]+-\d+:\d{12}:[a-zA-Z0-9_-]+$/),
});
export function feedbackConfig() {
  const parsed = feedbackSettings.safeParse(process.env);
  if (!parsed.success) throw unavailable();
  const topic = parsed.data.MANAGED_SES_TOPIC_ARN;
  return { topic, region: topic.split(":")[3] };
}
const settings = feedbackSettings.extend({
  MANAGED_SES_ACCESS_KEY_ID: z.string().min(1),
  MANAGED_SES_SECRET_ACCESS_KEY: z.string().min(1),
  MANAGED_SES_RATE: z.coerce.number().int().min(1).max(100).default(5),
});
export function unavailable() {
  return new ServiceUnavailableException(
    "Managed sending is unavailable. Contact support.",
  );
}
export class InvalidDomain extends ServiceUnavailableException {
  constructor() {
    super("Managed sending is unavailable. Contact support.");
  }
}
export async function managementRequest(
  execute: () => Promise<Response>,
  pace: () => Promise<void>,
  wait: (ms: number) => Promise<void> = pause,
) {
  for (let attempt = 0; ; attempt++) {
    await pace();
    try {
      const result = await execute();
      if ((result.status !== 429 && result.status < 500) || attempt === 3)
        return result;
      await result.body?.cancel();
    } catch {
      if (attempt === 3) throw unavailable();
    }
    await wait(1100 * 2 ** attempt + Math.floor(Math.random() * 300));
  }
}
export function hasManagedCredentials() {
  return settings.safeParse(process.env).success;
}
export function managedClient() {
  const result = settings.safeParse(process.env);
  if (!result.success) throw unavailable();
  const s = result.data;
  const topic = s.MANAGED_SES_TOPIC_ARN;
  const region = topic.split(":")[3];
  const account = topic.split(":")[4];
  const aws = new AwsClient({
    accessKeyId: s.MANAGED_SES_ACCESS_KEY_ID,
    secretAccessKey: s.MANAGED_SES_SECRET_ACCESS_KEY,
    service: "ses",
    region,
    retries: 0,
  });
  const deadline = Date.now() + 240000;
  const request = (
    path: string,
    body?: unknown,
    method = body ? "POST" : "GET",
  ) => {
    const execute = () =>
      aws.fetch("https://email." + region + ".amazonaws.com/v2/email" + path, {
        method,
        headers: { "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(10000),
      });
    if (path === "/outbound-emails") return execute();
    const action =
      method +
      path.replace(/^\/(identities|configuration-sets)\/[^/]+/, "/$1/:name");
    return managementRequest(execute, async () => {
      const delay = await managed.managementDelay(
        createDrizzleClient(),
        account + ":" + region + ":" + action,
      );
      if (delay === null || Date.now() + delay > deadline) throw unavailable();
      if (delay) await pause(delay);
    });
  };
  return { topic, region, account, request, rate: s.MANAGED_SES_RATE };
}
type Client = ReturnType<typeof managedClient>;
const identity = z.object({
  Tags: z.array(z.object({ Key: z.string(), Value: z.string() })).optional(),
  VerifiedForSendingStatus: z.boolean().optional(),
  DkimAttributes: z.object({
    Tokens: z.array(z.string().regex(/^[a-z0-9]+$/i)).length(3),
    Status: z.string().optional(),
    SigningEnabled: z.boolean().optional(),
    SigningHostedZone: z.string().optional(),
  }),
  MailFromAttributes: z
    .object({
      MailFromDomain: z.string().optional(),
      MailFromDomainStatus: z.string().optional(),
      BehaviorOnMxFailure: z.string().optional(),
    })
    .optional(),
});
async function create(client: Client, path: string, body: unknown) {
  const res = await client.request(path, body);
  if (res.ok) return;
  const data = (await res.json().catch(() => null)) as {
    __type?: string;
    code?: string;
  } | null;
  const code =
    res.headers.get("x-amzn-errortype") ?? data?.__type ?? data?.code;
  if (code?.split(":")[0]?.split("#").pop() !== "AlreadyExistsException")
    throw unavailable();
}
export const tenant = (grant: string) => "managed-" + grant;

async function setup(client: Client, domain: string, grant: string) {
  const name = tenant(grant);
  const Tags = [{ Key: "managed-grant", Value: grant }];
  await create(client, "/tenants", { TenantName: name, Tags });
  await create(client, "/configuration-sets", {
    ConfigurationSetName: name,
    Tags,
  });
  await create(client, "/configuration-sets/" + name + "/event-destinations", {
    EventDestinationName: "feedback",
    EventDestination: {
      Enabled: true,
      MatchingEventTypes: ["BOUNCE", "COMPLAINT"],
      SnsDestination: { TopicArn: client.topic },
    },
  });
  for (const resource of ["configuration-set/" + name, "identity/" + domain]) {
    await create(client, "/tenants/resources", {
      TenantName: name,
      ResourceArn:
        "arn:aws:ses:" + client.region + ":" + client.account + ":" + resource,
    });
  }
}
async function dnsResult<T>(lookup: Promise<T[]>) {
  try {
    return await lookup;
  } catch (error) {
    if (
      ["ENODATA", "ENOTFOUND"].includes(
        (error as NodeJS.ErrnoException).code ?? "",
      )
    )
      return [];
    throw unavailable();
  }
}
const clean = (s: string) => s.toLowerCase().replace(/\.$/, "");
export async function verifyDomain(
  client: Client,
  grant: string,
  domain: string,
  initial: boolean,
  provision = initial,
) {
  const path = "/identities/" + domain;
  let res = await client.request(path);
  if (res.status === 404 && initial) {
    await create(client, "/identities", {
      EmailIdentity: domain,
      Tags: [{ Key: "managed-grant", Value: grant }],
    });
    res = await client.request(path);
  }
  if (res.status === 404 && !initial) throw new InvalidDomain();
  if (!res.ok) throw unavailable();
  const data = identity.parse(await res.json());
  if (!data.Tags?.some((t) => t.Key === "managed-grant" && t.Value === grant))
    throw new InvalidDomain();
  const mail = "bounce." + domain;
  const custom = data.MailFromAttributes;
  const configured =
    custom?.MailFromDomain === mail &&
    custom.BehaviorOnMxFailure === "REJECT_MESSAGE";
  if (!configured) {
    const result = await client.request(
      path + "/mail-from",
      { MailFromDomain: mail, BehaviorOnMxFailure: "REJECT_MESSAGE" },
      "PUT",
    );
    if (!result.ok) throw unavailable();
  }
  const dkim = data.DkimAttributes;
  const zone = dkim.SigningHostedZone ?? "dkim.amazonses.com";
  const records: SendingRecord[] = await Promise.all(
    dkim.Tokens.map(async (token) => {
      const name = token + "._domainkey." + domain;
      const value = token + "." + zone;
      return {
        type: "CNAME" as const,
        name,
        value,
        verified: (await dnsResult(resolveCname(name))).some(
          (c) => clean(c) === clean(value),
        ),
      };
    }),
  );
  const mx = "feedback-smtp." + client.region + ".amazonses.com";
  const spf = "v=spf1 include:amazonses.com ~all";
  const [exchanges, txt, policy] = await Promise.all([
    dnsResult(resolveMx(mail)),
    dnsResult(resolveTxt(mail)),
    dnsResult(resolveTxt("_dmarc." + domain)),
  ]);
  const spfs = txt.map((t) => t.join("")).filter((t) => /^v=spf1\b/i.test(t));
  records.push(
    {
      type: "MX",
      name: mail,
      value: "10 " + mx,
      verified:
        exchanges.length === 1 &&
        exchanges[0]?.priority === 10 &&
        clean(exchanges[0].exchange) === mx,
    },
    {
      type: "TXT",
      name: mail,
      value: spf,
      verified: spfs.length === 1 && spfs[0] === spf,
    },
  );
  const dmarc = policy.some((t) =>
    /^v=DMARC1\s*;\s*p=(none|quarantine|reject)\b/i.test(t.join("")),
  )
    ? "found"
    : "check_parent";
  const verified =
    records.every((r) => r.verified) &&
    configured &&
    custom.MailFromDomainStatus === "SUCCESS" &&
    dkim.Status === "SUCCESS" &&
    !!dkim.SigningEnabled &&
    !!data.VerifiedForSendingStatus;
  // Show the records before attempting associations that require a verified identity.
  if (verified) {
    if (provision) await setup(client, domain, grant);
    const dest = await client.request(
      "/configuration-sets/" + tenant(grant) + "/event-destinations",
    );
    if (dest.status === 404) throw new InvalidDomain();
    if (!dest.ok) throw unavailable();
    const destinations = z
      .object({
        EventDestinations: z.array(
          z.object({
            Enabled: z.boolean().optional(),
            MatchingEventTypes: z.array(z.string()),
            SnsDestination: z.object({ TopicArn: z.string() }).optional(),
          }),
        ),
      })
      .parse(await dest.json());
    if (
      !destinations.EventDestinations.some(
        (x) =>
          x.Enabled &&
          x.SnsDestination?.TopicArn === client.topic &&
          ["BOUNCE", "COMPLAINT"].every((event) =>
            x.MatchingEventTypes.includes(event),
          ),
      )
    )
      throw new InvalidDomain();
  }
  return { records, dmarc, verified };
}

const tagged = z.object({
  Tags: z.array(z.object({ Key: z.string(), Value: z.string() })).optional(),
});
export async function removeResources(
  client: Client,
  { grant, domain }: { grant: string; domain: string },
) {
  const name = tenant(grant);
  const TenantName = name;
  async function remove(path: string, body?: unknown) {
    const response = await client.request(path, body, body ? "POST" : "DELETE");
    if (!response.ok && response.status !== 404) throw unavailable();
  }
  async function owned(path: string, tenantLookup = false) {
    const res = await client.request(
      path,
      tenantLookup ? { TenantName } : undefined,
    );
    if (res.status === 404) return false;
    if (!res.ok) throw unavailable();
    const json: unknown = await res.json();
    const data = tenantLookup
      ? z.object({ Tenant: tagged }).parse(json).Tenant
      : tagged.parse(json);
    if (data.Tags?.some((t) => t.Key === "managed-grant" && t.Value === grant))
      return true;
    // An unrelated pre-existing identity can have blocked initial setup.
    if (path.startsWith("/identities/")) return false;
    throw unavailable();
  }
  if (await owned("/tenants/get", true)) {
    for (const resource of [
      "configuration-set/" + name,
      "identity/" + domain,
    ]) {
      await remove("/tenants/resources/delete", {
        TenantName,
        ResourceArn:
          "arn:aws:ses:" +
          client.region +
          ":" +
          client.account +
          ":" +
          resource,
      });
    }
    await remove("/tenants/delete", { TenantName });
  }
  for (const path of ["/configuration-sets/" + name, "/identities/" + domain]) {
    if (await owned(path)) await remove(path);
  }
}
