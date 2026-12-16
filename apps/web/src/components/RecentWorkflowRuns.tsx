import {
  Disclosure,
  DisclosureButton,
  DisclosurePanel,
} from "@headlessui/react";
import { TbChevronDown, TbMail, TbWebhook } from "react-icons/tb";

import type { ListRunsResponseDtoRunsItemStepsItem } from "@subscriber.dev/api-client/hooks";
import { useListWorkflowRuns } from "@subscriber.dev/api-client/hooks";

function RunTime({ at }: { at: string }) {
  return (
    <time className="text-muted-foreground tabular-nums" dateTime={at}>
      {new Date(at).toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      })}
    </time>
  );
}

function StepTimeline({
  steps,
}: {
  steps: ListRunsResponseDtoRunsItemStepsItem[];
}) {
  if (!steps.length)
    return <p className="text-muted-foreground">No steps recorded.</p>;
  return (
    <ol aria-label="Step outcomes">
      {steps.map((step) => {
        const Icon = step.type === "webhook" ? TbWebhook : TbMail;
        const timestamp =
          step.status === "failed" ||
          step.status === "skipped" ||
          step.status === "cancelled"
            ? step.updatedAt
            : step.sentAt;
        const issue = step.status === "failed" || step.status === "bounced";
        return (
          <li
            key={step.stepOrder}
            className="group relative flex min-w-0 gap-3 pb-4 last:pb-0"
          >
            <span
              aria-hidden="true"
              className="absolute top-6 bottom-0 left-3 w-px -translate-x-1/2 bg-border group-last:hidden"
            />
            <span className="grid size-6 shrink-0 place-items-center rounded-full border text-muted-foreground">
              <Icon size={13} aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex min-h-6 flex-wrap items-center justify-between gap-x-4 gap-y-1">
                <span className="flex flex-wrap items-center gap-x-2">
                  <span className="capitalize">{step.type}</span>
                  <span aria-hidden="true" className="text-muted-foreground">
                    ·
                  </span>
                  <span
                    className={
                      issue
                        ? "text-red-600 dark:text-red-400"
                        : "text-muted-foreground"
                    }
                  >
                    {step.bounceType
                      ? step.bounceType === "hard"
                        ? "Hard bounce"
                        : "Soft bounce"
                      : step.status.charAt(0).toUpperCase() +
                        step.status.slice(1)}
                  </span>
                </span>
                {timestamp ? (
                  <RunTime at={timestamp} />
                ) : step.status === "pending" ? (
                  <span className="text-muted-foreground">
                    Scheduled <RunTime at={step.scheduledAt} />
                  </span>
                ) : null}
              </div>
              {step.errorMessage && (
                <p className="mt-1 wrap-anywhere text-muted-foreground">
                  {step.errorMessage}
                </p>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function RecentWorkflowRuns({
  workflowId,
  environment,
  user,
}: {
  workflowId: string;
  environment: string;
  user: string;
}) {
  const query = useListWorkflowRuns(
    workflowId,
    { limit: 10 },
    {
      request: { headers: { "x-environment-id": environment } },
      query: {
        queryKey: [
          "dashboard",
          user,
          environment,
          "recent-workflow-runs",
          workflowId,
        ],
      },
    },
  );
  const runs = query.data?.status === 200 ? query.data.data.runs : undefined;
  return (
    <section aria-labelledby="recent-runs" className="pb-8">
      <h2 id="recent-runs" className="sr-only">
        Recent runs
      </h2>
      {query.isError ? (
        <p>
          Couldn’t load runs.{" "}
          <button className="underline" onClick={() => void query.refetch()}>
            Retry
          </button>
        </p>
      ) : runs?.length === 0 ? (
        <p>No runs yet.</p>
      ) : !runs ? (
        <div
          role="status"
          aria-label="Loading runs"
          className="-mt-4 divide-y motion-safe:animate-pulse"
        >
          {[0, 1, 2].map((i) => (
            <div key={i} className="space-y-4 py-4">
              <div className="h-5 w-48 rounded bg-border" />
              {i === 0 &&
                [0, 1].map((n) => (
                  <div key={n} className="flex items-center gap-3">
                    <div className="size-6 rounded-full bg-border" />
                    <div className="h-3 w-28 rounded bg-border" />
                  </div>
                ))}
            </div>
          ))}
        </div>
      ) : (
        <ul className="-mt-4 divide-y">
          {runs.map((run, index) => (
            <Disclosure as="li" key={run.publicId} defaultOpen={index === 0}>
              <h3>
                <DisclosureButton className="group flex w-full cursor-pointer items-center gap-3 rounded py-4 text-left focus-visible:outline-2 focus-visible:outline-offset-2">
                  <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
                    <span className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className="font-medium wrap-anywhere">
                        {[
                          run.subscriber.email,
                          run.subscriber.name,
                          run.subscriber.externalId,
                        ].find(Boolean) ?? run.subscriber.publicId}
                      </span>
                      <span className="rounded-md border px-1.5 py-0.5 text-[11px] text-muted-foreground capitalize">
                        {run.status}
                      </span>
                    </span>
                    <span className="text-muted-foreground">
                      Triggered <RunTime at={run.triggeredAt} />
                    </span>
                  </span>
                  <TbChevronDown
                    size={15}
                    aria-hidden="true"
                    className="shrink-0 text-muted-foreground group-hover:text-foreground group-aria-expanded:rotate-180 motion-safe:transition-transform"
                  />
                </DisclosureButton>
              </h3>
              <DisclosurePanel className="pr-7 pb-5">
                <StepTimeline steps={run.steps} />
              </DisclosurePanel>
            </Disclosure>
          ))}
        </ul>
      )}
    </section>
  );
}
