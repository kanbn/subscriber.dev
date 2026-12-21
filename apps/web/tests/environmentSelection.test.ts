import assert from "node:assert/strict";
import test from "node:test";

import {
  environmentLabels,
  selectEnvironment,
} from "../src/components/environmentSelection";

const production = { publicId: "env1", name: "Production", slug: "prod" };
const staging = { publicId: "env2", name: "Staging", slug: "staging" };

void test("a cached list missing the remembered environment cannot select production during refresh", () => {
  assert.equal(
    selectEnvironment([production], undefined, "env2", false),
    undefined,
  );
  assert.equal(
    selectEnvironment([production, staging], undefined, "env2", true),
    staging,
  );
});

void test("only a successful refresh can fall back from a missing preference", () => {
  assert.equal(
    selectEnvironment([production], undefined, "gone", true),
    production,
  );
  assert.equal(selectEnvironment([], undefined, "gone", true), undefined);
});

void test("explicit links take precedence and never silently switch environments", () => {
  assert.equal(
    selectEnvironment([production, staging], "env2", "env1", false),
    staging,
  );
  assert.equal(
    selectEnvironment([production], "gone", "env1", true),
    undefined,
  );
});

void test("only colliding display names get a secondary identifier", () => {
  const other = { publicId: "env3", name: "Production", slug: "production" };
  const choices = environmentLabels([production, staging, other]);
  assert.deepEqual(
    choices.map((item) => item.name),
    ["Production · prod", "Staging", "Production · production"],
  );
  assert.equal(production.name, "Production");
});
