import Link from "next/link";
import { useRouter } from "next/router";
import {
  Disclosure,
  DisclosureButton,
  DisclosurePanel,
} from "@headlessui/react";
import { useRef } from "react";
import { TbChevronDown } from "react-icons/tb";

import { useListWorkflowRuns } from "@subscriber.dev/api-client/hooks";

import { RoutedRunPanel } from "./RoutedRunPanel";
import { RunTime, StepTimeline } from "./RunPanel";
import { StatusPill } from "./StatusPill";

export function RecentWorkflowRuns({
  runId,
  runsHref,
  stepQuery,
  workflowId,
  subscribersHref,
  environment,
  user,
}: {
  runId?: string;
  runsHref: string;
  stepQuery: string;
  workflowId: string;
  subscribersHref?: string;
  environment: string;
  user: string;
}) {
  const router = useRouter();
  const openedFromList = useRef<string | undefined>(undefined);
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
              <h3 className="relative flex items-center gap-3 py-4">
                <span className="min-w-0 font-medium wrap-anywhere">
                  {subscribersHref &&
                  run.subscriber.email &&
                  !run.subscriber.deleted ? (
                    <Link
                      prefetch={false}
                      href={
                        subscribersHref +
                        "/" +
                        encodeURIComponent(run.subscriber.publicId) +
                        "/activity"
                      }
                      className="relative z-10 underline decoration-border underline-offset-2 hover:decoration-current"
                    >
                      {run.subscriber.email}
                    </Link>
                  ) : (
                    ([
                      run.subscriber.email,
                      run.subscriber.name,
                      run.subscriber.externalId,
                    ].find(Boolean) ?? run.subscriber.publicId)
                  )}
                </span>
                <StatusPill status={run.status} />
                <DisclosureButton className="group ml-auto flex cursor-pointer items-center gap-3 text-right after:absolute after:inset-0 after:rounded focus-visible:after:outline-2">
                  <span className="text-muted-foreground">
                    Triggered <RunTime at={run.triggeredAt} />
                  </span>
                  <TbChevronDown
                    size={15}
                    aria-hidden="true"
                    className="shrink-0 text-muted-foreground group-hover:text-foreground group-aria-expanded:rotate-180 motion-safe:transition-transform"
                  />
                </DisclosureButton>
              </h3>
              <DisclosurePanel className="pr-7 pb-5">
                <StepTimeline
                  steps={run.steps}
                  onOpen={(emailId) => {
                    openedFromList.current = run.publicId;
                    void router.push(
                      runsHref +
                        "/" +
                        encodeURIComponent(run.publicId) +
                        "/emails/" +
                        encodeURIComponent(emailId) +
                        stepQuery,
                      undefined,
                      { scroll: false },
                    );
                  }}
                />
              </DisclosurePanel>
            </Disclosure>
          ))}
        </ul>
      )}
      <RoutedRunPanel
        environment={environment}
        user={user}
        workflowId={workflowId}
        runId={runId}
        listed={runs?.find((run) => run.publicId === runId)}
        pending={query.isPending}
        onClose={() => {
          if (!runId) return;
          if (openedFromList.current === runId) router.back();
          else
            void router.replace(runsHref + stepQuery, undefined, {
              scroll: false,
            });
        }}
      />
    </section>
  );
}
