import Link from "next/link";
import { useRouter } from "next/router";
import {
  Disclosure,
  DisclosureButton,
  DisclosurePanel,
} from "@headlessui/react";
import { useRef, useState } from "react";
import { TbChevronRight } from "react-icons/tb";

import type { ListEnvironmentRunsResponseDtoRunsItem as ActivityRun } from "@subscriber.dev/api-client/hooks";
import {
  useListEnvironmentRuns,
  useListRequestLogs,
} from "@subscriber.dev/api-client/hooks";

import { TableSkeletonRows } from "~/components/TableSkeletonRows";
import { EmptyTableRow } from "./EmptyTableRow";
import { ListSearchHeader } from "./ListSearchHeader";
import { RoutedRunPanel, subscriberLabel } from "./RoutedRunPanel";
import { StepTimeline } from "./RunPanel";
import { StatusPill } from "./StatusPill";

// Stack source and subscriber opposite status and time when the sidebar narrows the table.
const activityRow = [
  "border-t transition-colors focus-within:bg-border/40 hover:bg-border/40",
  "@max-[640px]:grid @max-[640px]:grid-cols-[minmax(0,1fr)_auto] @max-[640px]:items-center @max-[640px]:gap-y-1 @max-[640px]:py-3 @max-[640px]:[&>td]:py-0",
  "@max-[640px]:[&>td:nth-child(3)]:col-start-2 @max-[640px]:[&>td:nth-child(3)]:row-start-1 @max-[640px]:[&>td:nth-child(3)]:text-right",
].join(" ");
const pageSize = 20;
const pollingIntervalMs = 5_000;

interface ActivityProps {
  environment: string;
  user: string;
}

interface ActivityLinks {
  runId?: string;
  broadcastsHref: string;
  workflowsHref: string;
  subscribersHref: string;
}

export function ActivityLog({
  href,
  requests,
  ...props
}: ActivityProps &
  ActivityLinks & {
    href: string;
    requests: boolean;
  }) {
  const [search, setSearch] = useState("");
  const [includeDashboard, setIncludeDashboard] = useState(false);
  return (
    <>
      <ListSearchHeader title="Activity" setSearch={setSearch} />
      <nav
        aria-label="Activity views"
        className="mb-5 flex flex-wrap gap-x-5 gap-y-2 border-b text-xs"
      >
        {["Workflows", "Requests"].map((label) => {
          const active = requests === (label === "Requests");
          return (
            <Link
              key={label}
              href={label === "Requests" ? href + "/requests" : href}
              aria-current={active ? "page" : undefined}
              className={`border-b-2 pb-2 ${active ? "border-current font-medium" : "border-transparent text-muted-foreground"}`}
            >
              {label}
            </Link>
          );
        })}
        {requests && (
          <label className="ml-auto flex cursor-pointer items-center gap-2 pb-2 text-muted-foreground">
            <input
              type="checkbox"
              checked={includeDashboard}
              onChange={(e) => setIncludeDashboard(e.target.checked)}
              className="accent-foreground"
            />
            Show dashboard requests
          </label>
        )}
      </nav>
      {requests ? (
        <Requests
          key={search + ":" + includeDashboard}
          {...props}
          search={search}
          includeDashboard={includeDashboard}
        />
      ) : (
        <WorkflowActivity href={href} key={search} {...props} search={search} />
      )}
    </>
  );
}

function WorkflowActivity({
  environment,
  user,
  broadcastsHref,
  workflowsHref,
  subscribersHref,
  href,
  runId,
  search,
}: ActivityProps & ActivityLinks & { href: string; search: string }) {
  const [offset, setOffset] = useState(0);
  const router = useRouter();
  const openedFromList = useRef<string | undefined>(undefined);
  const query = useListEnvironmentRuns(
    { limit: pageSize + 1, offset, q: search || undefined },
    {
      request: { headers: { "x-environment-id": environment } },
      query: {
        enabled: Boolean(environment),
        refetchInterval: offset === 0 ? pollingIntervalMs : false,
        queryKey: [
          "dashboard",
          user,
          environment,
          "workflow-activity",
          search,
          offset,
        ],
      },
    },
  );
  const runs = query.data?.status === 200 ? query.data.data.runs : undefined;
  const listed = runs?.find((run) => run.publicId === runId);
  return (
    <section aria-label="Workflow runs">
      {query.isError ? (
        <p>
          Couldn’t load runs.{" "}
          <button className="underline" onClick={() => void query.refetch()}>
            Retry
          </button>
        </p>
      ) : (
        <RunTable
          href={href}
          runs={runs?.slice(0, pageSize)}
          searching={Boolean(search)}
          subscribersHref={subscribersHref}
          workflowsHref={workflowsHref}
          broadcastsHref={broadcastsHref}
          onOpen={(id) => {
            openedFromList.current = id;
          }}
        />
      )}
      <RoutedRunPanel
        environment={environment}
        user={user}
        runId={runId}
        listed={listed}
        pending={query.isPending}
        onClose={() => {
          if (!runId) return;
          if (openedFromList.current === runId) router.back();
          else void router.replace(href, undefined, { scroll: false });
        }}
      />
      <Pagination
        offset={offset}
        setOffset={setOffset}
        hasNext={(runs?.length ?? 0) > pageSize}
      />
    </section>
  );
}

export function RunTable({
  expandable = false,
  runs,
  href,
  subscribersHref,
  workflowsHref,
  broadcastsHref,
  searching = false,
  onOpen,
}: Omit<ActivityLinks, "runId"> & {
  href: string;
  runs: ActivityRun[] | undefined;
  expandable?: boolean;
  searching?: boolean;
  onOpen?: (id: string) => void;
}) {
  return (
    <div className="@container">
      <table aria-busy={!runs} className="w-full table-fixed text-left text-xs">
        <thead className="text-muted-foreground @max-[640px]:sr-only">
          <tr>
            <th scope="col" className="w-[26%] px-3 pb-2 font-medium">
              Source
            </th>
            <th scope="col" className="px-3 pb-2 font-medium">
              Subscriber
            </th>
            <th scope="col" className="w-28 px-3 pb-2 font-medium">
              Status
            </th>
            <th
              scope="col"
              className="w-44 px-3 pb-2 text-right font-medium"
              aria-sort="descending"
            >
              Time
            </th>
          </tr>
        </thead>
        <tbody>
          {!runs ? (
            <TableSkeletonRows columns={4} />
          ) : !runs.length ? (
            <EmptyTableRow columns={4} label="runs" searching={searching} />
          ) : (
            runs.map((run) => (
              <Disclosure key={run.publicId}>
                <tr className={activityRow + " relative cursor-pointer"}>
                  <td
                    className="truncate px-3 py-3"
                    title={run.broadcast?.name ?? run.workflow?.name}
                  >
                    {expandable && (
                      <DisclosureButton
                        aria-label={`Run details for ${subscriberLabel(run.subscriber)}`}
                        className="group mr-2 inline-flex cursor-pointer align-middle text-muted-foreground after:absolute after:inset-0 focus-visible:after:outline-2"
                      >
                        <TbChevronRight
                          aria-hidden="true"
                          size={14}
                          className="group-aria-expanded:rotate-90 motion-safe:transition-transform"
                        />
                      </DisclosureButton>
                    )}
                    {run.broadcast && !run.broadcast.deleted ? (
                      <Link
                        href={
                          broadcastsHref +
                          "/" +
                          encodeURIComponent(run.broadcast.publicId)
                        }
                        prefetch={false}
                        className="relative z-10 underline-offset-2 hover:underline"
                      >
                        Broadcast · {run.broadcast.name}
                      </Link>
                    ) : run.broadcast ? (
                      `Broadcast · ${run.broadcast.name} (deleted)`
                    ) : run.workflow && !run.workflow.deleted ? (
                      <Link
                        prefetch={false}
                        href={
                          workflowsHref +
                          "/" +
                          encodeURIComponent(run.workflow.publicId) +
                          "/runs"
                        }
                        className="relative z-10 underline-offset-2 hover:underline"
                      >
                        {run.workflow.name}
                      </Link>
                    ) : (
                      run.workflow?.name
                    )}
                  </td>
                  <td className="min-w-0 truncate px-3 py-3">
                    <SubscriberLink
                      subscriber={run.subscriber}
                      href={subscribersHref}
                    />
                  </td>
                  <td className="px-3 py-3">
                    <Link
                      href={href + "/runs/" + encodeURIComponent(run.publicId)}
                      scroll={false}
                      prefetch={false}
                      className={
                        expandable
                          ? "relative z-10"
                          : "cursor-pointer after:absolute after:inset-0 focus-visible:after:outline-2"
                      }
                      aria-label={`View run for ${subscriberLabel(run.subscriber)} · ${run.broadcast?.name ?? run.workflow?.name ?? "Workflow"} · ${run.status}`}
                      onNavigate={() => onOpen?.(run.publicId)}
                    >
                      <StatusPill status={run.status} />
                    </Link>
                  </td>
                  <td className="px-3 py-3 text-right whitespace-nowrap tabular-nums">
                    <time dateTime={run.triggeredAt}>
                      {new Date(run.triggeredAt).toLocaleString(undefined, {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                    </time>
                  </td>
                </tr>
                {expandable && (
                  <DisclosurePanel as="tr">
                    <td colSpan={4} className="px-3 pt-1 pb-4 sm:pl-8">
                      <StepTimeline
                        runHref={
                          href + "/runs/" + encodeURIComponent(run.publicId)
                        }
                        steps={[...run.steps].sort(
                          (a, b) => a.stepOrder - b.stepOrder,
                        )}
                      />
                    </td>
                  </DisclosurePanel>
                )}
              </Disclosure>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

function SubscriberLink({
  subscriber,
  href,
}: {
  subscriber: ActivityRun["subscriber"];
  href: string;
}) {
  const label = subscriberLabel(subscriber);
  if (subscriber.deleted) return label;
  return (
    <Link
      prefetch={false}
      href={href + "/" + encodeURIComponent(subscriber.publicId) + "/activity"}
      className="relative z-10 block w-fit max-w-full truncate underline-offset-2 hover:underline"
      title={label}
    >
      {label}
    </Link>
  );
}

function Requests({
  environment,
  user,
  search,
  includeDashboard,
}: ActivityProps & { search: string; includeDashboard: boolean }) {
  const [offset, setOffset] = useState(0);
  const query = useListRequestLogs(
    {
      limit: pageSize + 1,
      offset,
      q: search || undefined,
      includeDashboard: includeDashboard ? "true" : "false",
    },
    {
      request: { headers: { "x-environment-id": environment } },
      query: {
        enabled: Boolean(environment),
        refetchInterval: offset === 0 ? pollingIntervalMs : false,
        queryKey: [
          "dashboard",
          user,
          environment,
          "request-logs",
          search,
          includeDashboard,
          offset,
        ],
      },
    },
  );
  const logs = query.data?.status === 200 ? query.data.data.logs : undefined;

  return (
    <section aria-label="API request logs" className="pb-8">
      {query.isError ? (
        <p>
          Couldn’t load activity.{" "}
          <button className="underline" onClick={() => void query.refetch()}>
            Retry
          </button>
        </p>
      ) : (
        <div className="@container">
          <table
            aria-busy={!logs}
            className="w-full table-fixed text-left text-xs"
          >
            <caption className="sr-only">API requests, newest first</caption>
            <thead className="text-muted-foreground @max-[640px]:sr-only">
              <tr>
                <th scope="col" className="w-20 px-3 pb-2 font-medium">
                  Method
                </th>
                <th scope="col" className="px-3 pb-2 font-medium">
                  Endpoint
                </th>
                <th scope="col" className="w-20 px-3 pb-2 font-medium">
                  Status
                </th>
                <th
                  scope="col"
                  aria-sort="descending"
                  className="w-52 px-3 pb-2 text-right font-medium"
                >
                  Time
                </th>
              </tr>
            </thead>
            <tbody>
              {!logs ? (
                <TableSkeletonRows columns={4} />
              ) : !logs.length ? (
                <EmptyTableRow
                  columns={4}
                  label="requests"
                  searching={Boolean(search)}
                />
              ) : (
                logs.slice(0, pageSize).map((log) => (
                  <tr
                    key={log.publicId}
                    className={
                      activityRow + " @max-[500px]:grid-cols-[auto_auto_1fr]"
                    }
                  >
                    <td className="px-3 py-3 font-medium">{log.method}</td>
                    <td className="min-w-0 px-3 py-3 wrap-anywhere @max-[500px]:col-span-3 @max-[500px]:row-start-2">
                      <code>{log.endpoint}</code>
                      {log.dashboard && (
                        <span className="ml-2 whitespace-nowrap text-muted-foreground">
                          Dashboard
                        </span>
                      )}
                    </td>
                    <td
                      className={`px-3 py-3 tabular-nums @max-[500px]:px-0 ${log.status >= 400 ? "text-amber-700 dark:text-amber-400" : ""}`}
                    >
                      {log.status}
                    </td>
                    <td className="px-3 py-3 text-right whitespace-nowrap tabular-nums @max-[500px]:col-start-3 @max-[500px]:row-start-1">
                      <time dateTime={log.createdAt}>
                        {new Date(log.createdAt).toLocaleString(undefined, {
                          dateStyle: "medium",
                          timeStyle: "medium",
                        })}
                      </time>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
      <Pagination
        offset={offset}
        setOffset={setOffset}
        hasNext={(logs?.length ?? 0) > pageSize}
      />
    </section>
  );
}

function Pagination({
  offset,
  setOffset,
  hasNext,
}: {
  offset: number;
  setOffset: (value: number) => void;
  hasNext: boolean;
}) {
  if (!offset && !hasNext) return null;
  return (
    <nav aria-label="Activity pages" className="mt-4 flex gap-4 text-xs">
      {offset > 0 && (
        <button
          className="underline"
          onClick={() => setOffset(offset - pageSize)}
        >
          Previous
        </button>
      )}
      {hasNext && (
        <button
          className="underline"
          onClick={() => setOffset(offset + pageSize)}
        >
          Next
        </button>
      )}
    </nav>
  );
}
