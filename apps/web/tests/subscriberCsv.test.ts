import assert from "node:assert/strict";
import test from "node:test";

import {
  mapColumns,
  mappingIssues,
  parseContact,
} from "@subscriber.dev/shared/subscriberCsv";

import { parseSubscriberFile } from "../src/components/parseSubscriberFile";

const parseSubscribers = (text: string) =>
  mapColumns(parseSubscriberFile(text));

function reviewSubscribers(file: ReturnType<typeof mapColumns>) {
  const issues = mappingIssues(file);
  const subscribers = file.rows.map((values) => {
    const { data, error } = parseContact(file.fields, values);
    if (error) issues.push(error);
    return data;
  });
  return { issues, subscribers };
}

void test("parses UTF-8 headers, quoted commas, blank cells and leading zeros", () => {
  const file = parseSubscribers(
    '\uFEFFEmail address,First Name,Display name,External ID,Other\r\njo@example.com,,"Jones, Jo",001,skip\r\n',
  );
  assert.deepEqual(reviewSubscribers(file), {
    issues: [],
    subscribers: [
      { email: "jo@example.com", name: "Jones, Jo", externalId: "001" },
    ],
  });
});

void test("subscription columns can opt out, never opt existing subscribers back in", () => {
  for (const [header, values] of [
    ["status", "subscribed,unsubscribed"],
    ["subscribed", "yes,no"],
    ["Accepts Email Marketing", "yes,no"],
    ["accepts_marketing", "true,false"],
    ["Do not email", "no,yes"],
    ["unsubscribed", "0,1"],
    ["email status", "subscribed,unsubscribed"],
  ] as const) {
    const [first, second] = values.split(",");
    const review = reviewSubscribers(
      mapColumns({
        headers: ["External ID", header],
        rows: [
          ["a", first ?? ""],
          ["b", second ?? ""],
        ],
        lines: [2, 3],
      }),
    );
    assert.deepEqual(review, {
      issues: [],
      subscribers: [{ externalId: "a" }, { externalId: "b", optOut: true }],
    });
  }
});

void test("blocks ambiguous, incomplete and oversized imports", () => {
  for (const csv of [
    "email\nfoo",
    "email,name\n,Jo",

    "email,email address\na@b.co,b@c.co",
    "external_id,subscribed\n1,unknown",
    "external_id,subscribed\n1,",
    "name\nJo",
    "email,unsubscribed_at\na@b.co,2026",
    "external_id\n" + "x".repeat(256),
  ]) {
    assert(reviewSubscribers(parseSubscribers(csv)).issues.length > 0, csv);
  }
  assert.throws(() => parseSubscribers('email,name\n"broken,Jo'));
});

void test("previews just the first contact before uploading a large file", () => {
  const file = parseSubscribers(
    'email,name\r\n\r\na@b.co,"A\r\nB"\r\n' +
      "next@example.com,C\n".repeat(100001),
  );
  assert.deepEqual(file.lines, [3]);
  assert.equal(file.rows.length, 1);
});

void test("consent columns cannot be ignored or inverted", () => {
  for (const name of [
    "Accepts Email Marketing",
    "unsubscribed",
    "opt_out",
    "Do Not Email",
    "status",
  ]) {
    const file = parseSubscribers("email," + name + "\nexample@test.dev,no");
    for (const field of [
      "skip",
      "email",
      "subscribed",
      "unsubscribed",
    ] as const) {
      if (file.fields[1] === field) continue;
      assert(mappingIssues({ ...file, fields: ["email", field] }).length > 0);
    }
  }
  for (const name of [
    "Email permission",
    "Marketing eligibility",
    "unsubscribed_at",
    "suppressed",
    "Bounced",
  ]) {
    assert(
      mappingIssues(parseSubscribers("email," + name + "\nexample@test.dev,no"))
        .length > 0,
    );
  }
});
