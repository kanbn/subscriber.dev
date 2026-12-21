import { Command } from "commander";
import { afterEach, expect, it, vi } from "vitest";

import { registerListsCommand } from "../lists.js";

vi.mock("../../auth.js", () => ({ ensureLoggedIn: vi.fn() }));
vi.mock("../../context.js", () => ({ requireEnvironmentId: vi.fn() }));
vi.mock("@subscriber.dev/api-client/cli", () => ({
  archiveList: () =>
    Promise.resolve({
      status: 404,
      data: { message: "List unavailable" },
    }),
  setListSubscription: () =>
    Promise.resolve({
      status: 409,
      data: { message: "Consent changed" },
    }),
}));
const previous = process.exitCode;
afterEach(() => {
  process.exitCode = previous;
  vi.restoreAllMocks();
});
it.each([
  { args: ["archive", "list"], message: "List unavailable" },
  { args: ["subscribe", "list", "person"], message: "Consent changed" },
])("fails without printing success for $message", async ({ args, message }) => {
  const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const program = new Command();
  registerListsCommand(program);
  await program.parseAsync(["lists", ...args, "--json"], { from: "user" });
  expect(log).not.toHaveBeenCalled();
  expect(error).toHaveBeenCalledWith("Error: " + message);
  expect(process.exitCode).toBe(1);
});
