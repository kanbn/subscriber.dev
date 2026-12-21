import type { Command } from "commander";

import {
  archiveList,
  createList,
  getLists,
  getListSubscriptions,
  setListSubscription,
  updateList,
} from "@subscriber.dev/api-client/cli";

import { ensureLoggedIn } from "../auth.js";
import { requireEnvironmentId } from "../context.js";
import { printResult } from "../output.js";
import { run } from "../run.js";

interface Options {
  environment?: string;
  json?: boolean;
  description?: string;
  private?: boolean;
  revision?: string;
}
function start(opts: Options) {
  ensureLoggedIn();
  requireEnvironmentId(opts);
}
function checked<T>(response: { status: number; data: T }) {
  if (response.status < 200 || response.status >= 300) {
    const body: unknown = response.data;
    throw new Error(
      body &&
        typeof body === "object" &&
        "message" in body &&
        typeof body.message === "string"
        ? body.message
        : "List request failed (HTTP " + response.status + ").",
    );
  }
  return response.data;
}
export function registerListsCommand(program: Command) {
  const lists = program
    .command("lists")
    .description("Manage lists and email subscriptions");
  const command = (name: string) =>
    lists
      .command(name)
      .option("--environment <environmentId>", "environment public ID")
      .option("--json", "output as JSON");
  command("list").action(
    run(async (opts: Options) => {
      start(opts);
      printResult(checked(await getLists()).lists, opts);
    }),
  );
  const fields = (name: string) =>
    command(name)
      .option("--description <text>")
      .option("--private", "hide in email preferences");
  fields("create <name>").action(
    run(async (name: string, opts: Options) => {
      start(opts);
      printResult(
        checked(
          await createList({
            name,
            description: opts.description,
            visible: !opts.private,
          }),
        ),
        opts,
      );
    }),
  );
  fields("update <listId> <name>")
    .description(
      "Replace all list details, including description and visibility",
    )
    .action(
      run(async (id: string, name: string, opts: Options) => {
        start(opts);
        printResult(
          checked(
            await updateList(encodeURIComponent(id), {
              name,
              description: opts.description,
              visible: !opts.private,
            }),
          ),
          opts,
        );
      }),
    );
  command("archive <listId>").action(
    run(async (id: string, opts: Options) => {
      start(opts);
      checked(await archiveList(encodeURIComponent(id)));
      printResult({ archived: true }, opts);
    }),
  );
  command("subscriptions <subscriberId>").action(
    run(async (id: string, opts: Options) => {
      start(opts);
      printResult(
        checked(await getListSubscriptions(encodeURIComponent(id))),
        opts,
      );
    }),
  );
  for (const action of ["subscribe", "unsubscribe"]) {
    command(action + " <listId> <subscriberId>")
      .option(
        "--revision <revision>",
        "latest consent revision, only after fresh permission",
      )
      .action(
        run(async (id: string, subscriberId: string, opts: Options) => {
          start(opts);
          printResult(
            checked(
              await setListSubscription(encodeURIComponent(id), {
                subscriberId,
                subscribed: action === "subscribe",
                revision: opts.revision,
                channel: "email",
              }),
            ),
            opts,
          );
        }),
      );
  }
}
