import assert from "node:assert/strict";
import test from "node:test";

import type { SavedSubscriber } from "../src/components/subscriberChanges";
import { saveSubscriber } from "../src/components/subscriberChanges";

const contact = { email: "jo@example.com" };
const initial = {
  publicId: "member/42",
  contact,
  subscribed: true,
  tags: ["Customer", "a/b"],
};

void test("editing tags preserves other fields and keeps tag names out of the URL", async (t) => {
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    assert.equal(new Headers(init.headers).get("x-environment-id"), "sandbox");
    calls.push(
      [
        init.method,
        new URL(url, "https://example.org").pathname,
        typeof init.body === "string" ? init.body : "",
      ]
        .join(" ")
        .trim(),
    );
    return Promise.resolve(Response.json({}));
  });
  await saveSubscriber(
    "sandbox",
    { ...initial, contact: { ...contact, externalId: " 42 " } },
    {
      ...initial,
      contact: { ...contact, externalId: "42" },
      tags: ["Customer", ".."],
    },
    () => undefined,
  );
  assert.deepEqual(calls, [
    'PATCH /subscribers/member%2F42/tags {"add":[".."],"remove":["a/b"]}',
  ]);
});

void test("a failed tag write retries without creating another subscriber", async (t) => {
  let saved: SavedSubscriber | undefined;
  const draft = { contact, subscribed: false, tags: ["Customer", "Product"] };
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    calls.push(new URL(url, "https://example.org").pathname);
    if (calls.length === 1) {
      assert(typeof init.body === "string");
      assert.deepEqual(JSON.parse(init.body), {
        ...contact,
        preferences: { email: false },
      });
      return Promise.resolve(
        Response.json(
          { subscriber: { publicId: "new" }, preferences: { email: false } },
          { status: 201 },
        ),
      );
    }
    if (calls.length === 2) return Promise.reject(new Error("offline"));
    return Promise.resolve(Response.json({}));
  });
  const submit = () =>
    saveSubscriber("sandbox", saved, draft, (snapshot) => {
      saved = snapshot;
    });
  await assert.rejects(submit, /offline/);
  assert.deepEqual(saved?.tags, []);
  await submit();
  assert.deepEqual(saved.tags, draft.tags);
  assert.deepEqual(calls, [
    "/subscribers",
    ...Array<string>(2).fill("/subscribers/new/tags"),
  ]);
});

void test("opt out before other changes and only opt in after successful edits", async (t) => {
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", (url: string) => {
    calls.push(
      new URL(url, "https://example.org").pathname.split("/").at(-1) ?? "",
    );
    return Promise.resolve(Response.json({}));
  });
  const optedOut = {
    ...initial,
    subscribed: false,
    tags: [...initial.tags, "extra"],
  };
  await saveSubscriber("sandbox", initial, optedOut, () => undefined);
  await saveSubscriber("sandbox", optedOut, initial, () => undefined);
  assert.deepEqual(calls, ["preferences", "tags", "tags", "preferences"]);
});
