import { resolveCname, resolveMx, resolveTxt } from "node:dns/promises";
import { beforeEach, expect, it, vi } from "vitest";

import {
  domainSchema,
  managementRequest,
  removeResources,
  verifyDomain,
} from "../managedSes.js";

vi.mock("node:dns/promises", () => ({
  resolveCname: vi.fn(),
  resolveMx: vi.fn(),
  resolveTxt: vi.fn(),
}));
const domain = "news.example.com";
const grant = "grant1";
const topic = "arn:aws:sns:us-east-1:123456789012:managed";
const details = {
  Tags: [{ Key: "managed-grant", Value: grant }],
  DkimAttributes: {
    Tokens: ["first", "second", "third"],
    SigningHostedZone: "dkim.us-east-1.amazonses.com",
    SigningEnabled: true,
    Status: "SUCCESS",
  },
  VerifiedForSendingStatus: true,
  MailFromAttributes: {
    MailFromDomainStatus: "SUCCESS",
    MailFromDomain: "bounce." + domain,
    BehaviorOnMxFailure: "REJECT_MESSAGE",
  },
};
function fake(data: unknown = details, events = ["BOUNCE", "COMPLAINT"]) {
  const request = vi.fn((path: string, body?: unknown, method?: string) => {
    if (method === "PUT" || body) return Promise.resolve(Response.json({}));
    if (path === "/identities/" + domain)
      return Promise.resolve(Response.json(data));
    if (path.endsWith("event-destinations"))
      return Promise.resolve(
        Response.json({
          EventDestinations: [
            {
              Enabled: true,
              MatchingEventTypes: events,
              SnsDestination: { TopicArn: topic },
            },
          ],
        }),
      );
    throw new Error("Unexpected provider request");
  });
  return {
    request,
    region: "us-east-1",
    account: "123456789012",
    rate: 5,
    topic,
  };
}
beforeEach(() => {
  vi.mocked(resolveCname).mockImplementation((name) =>
    Promise.resolve([name.split(".")[0] + ".dkim.us-east-1.amazonses.com."]),
  );
  vi.mocked(resolveMx).mockResolvedValue([
    { priority: 10, exchange: "feedback-smtp.us-east-1.amazonses.com" },
  ]);
  vi.mocked(resolveTxt).mockImplementation((name) =>
    Promise.resolve([
      name.startsWith("_dmarc")
        ? ["v=DMARC1; p=reject"]
        : ["v=spf1 ", "include:amazonses.com ~all"],
    ]),
  );
});
it("creates a tagged identity, dedicated tenant, configuration set, feedback destination and resource links", async () => {
  const client = fake();
  client.request.mockResolvedValueOnce(new Response(null, { status: 404 }));
  const result = await verifyDomain(client, grant, domain, true);
  expect(result.verified).toBe(true);
  expect(result.records).toHaveLength(5);
  expect(result.dmarc).toBe("found");
  expect(client.request).toHaveBeenCalledWith("/identities", {
    EmailIdentity: domain,
    Tags: details.Tags,
  });
  expect(client.request).toHaveBeenCalledWith("/tenants", {
    TenantName: "managed-grant1",
    Tags: details.Tags,
  });
  expect(client.request).toHaveBeenCalledWith(
    "/configuration-sets/managed-grant1/event-destinations",
    expect.objectContaining({ EventDestinationName: "feedback" }),
  );
  expect(client.request).toHaveBeenCalledWith("/tenants/resources", {
    TenantName: "managed-grant1",
    ResourceArn: "arn:aws:ses:us-east-1:123456789012:identity/news.example.com",
  });
});
it("does not adopt an existing identity or activate without both feedback channels", async () => {
  const existing = fake({ ...details, Tags: [] });
  await expect(verifyDomain(existing, grant, domain, true)).rejects.toThrow(
    /unavailable/,
  );
  expect(existing.request).toHaveBeenCalledTimes(1);
  await expect(
    verifyDomain(fake(details, ["BOUNCE"]), grant, domain, false),
  ).rejects.toThrow(/unavailable/);
});
it("requires matching DNS and provider verification, with no MAIL FROM fallback", async () => {
  const client = fake({ ...details, MailFromAttributes: undefined });
  expect((await verifyDomain(client, grant, domain, true)).verified).toBe(
    false,
  );
  expect(client.request.mock.calls.some(([path]) => path === "/tenants")).toBe(
    false,
  );
  expect(client.request).toHaveBeenCalledWith(
    "/identities/news.example.com/mail-from",
    {
      MailFromDomain: "bounce.news.example.com",
      BehaviorOnMxFailure: "REJECT_MESSAGE",
    },
    "PUT",
  );
  expect(
    (
      await verifyDomain(
        fake({ ...details, VerifiedForSendingStatus: false }),
        grant,
        domain,
        false,
      )
    ).verified,
  ).toBe(false);
  vi.mocked(resolveCname).mockResolvedValueOnce([]);
  vi.mocked(resolveTxt).mockResolvedValueOnce([
    ["v=spf1 include:amazonses.com ~all"],
    ["v=spf1 -all"],
  ]);
  const result = await verifyDomain(fake(), grant, domain, false);
  expect(result.verified).toBe(false);
  expect(result.records.filter((r) => !r.verified).map((r) => r.type)).toEqual([
    "CNAME",
    "TXT",
  ]);
});
it("only accepts DNS names", () => {
  for (const name of [
    "http://example.com",
    "*.example.com",
    "bad..example.com",
    "example.com/path",
    "user@example.com",
    "localhost",
    "10.0.0.1",
  ])
    expect(domainSchema.safeParse(name).success).toBe(false);
  expect(domainSchema.parse("News.Example.com")).toBe(domain);
});

it("paces management calls and retries throttling and outages only", async () => {
  const execute = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 429 }))
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce(new Response(null, { status: 404 }));
  const pace = vi.fn(),
    wait = vi.fn();
  expect((await managementRequest(execute, pace, wait)).status).toBe(404);
  expect(pace).toHaveBeenCalledTimes(3);
  expect(wait).toHaveBeenCalledTimes(2);
});
it("removes owned resources only and tolerates already deleted resources", async () => {
  const client = fake();
  client.request.mockImplementation((path, body, method) => {
    if (path === "/tenants/get")
      return Promise.resolve(Response.json({ Tenant: details }));
    if (path.startsWith("/identities/"))
      return Promise.resolve(Response.json({ Tags: [] }));
    if (body || method === "DELETE")
      return Promise.resolve(new Response(null, { status: 404 }));
    return Promise.resolve(Response.json(details));
  });
  await removeResources(client, { grant, domain });
  expect(client.request).toHaveBeenCalledWith(
    "/tenants/delete",
    { TenantName: "managed-" + grant },
    "POST",
  );
  expect(client.request).toHaveBeenCalledWith(
    "/configuration-sets/managed-" + grant,
    undefined,
    "DELETE",
  );
  expect(client.request).not.toHaveBeenCalledWith(
    "/identities/" + domain,
    undefined,
    "DELETE",
  );
});
