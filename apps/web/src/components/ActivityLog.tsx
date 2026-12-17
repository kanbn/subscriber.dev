import Link from "next/link";
import { useState } from "react";

import {
  useListEnvironmentRuns,
  useListRequestLogs,
} from "@subscriber.dev/api-client/hooks";

import { TableSkeletonRows } from "~/components/TableSkeletonRows";

const pageSize = 20;
const pollingIntervalMs = 5_000;

interface ActivityProps {
  environment: string;
  user: string;
}

export function ActivityLog({
  href,
  requests,
  broadcastsHref,
  ...props
}: ActivityProps & {
  href: string;
  requests: boolean;
  broadcastsHref: string;
}) {
  return (
    <>
      <nav
        aria-label="Activity views"
        className="mb-5 flex gap-5 border-b text-xs"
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
      </nav>
      {requests ? (
        <Requests {...props} />
      ) : (
        <WorkflowActivity {...props} broadcastsHref={broadcastsHref} />
      )}
    </>
  );
}

function WorkflowActivity({
  environment,
  user,
  broadcastsHref,
}: ActivityProps & { broadcastsHref: string }) {
  const [offset, setOffset] = useState(0);
  const query = useListEnvironmentRuns(
    { limit: pageSize + 1, offset },
    {
      request: { headers: { "x-environment-id": environment } },
      query: {
        enabled: Boolean(environment),
        refetchInterval: offset === 0 ? pollingIntervalMs : false,
        queryKey: ["dashboard", user, environment, "workflow-activity", offset],
      },
    },
  );
  const runs = query.data?.status === 200 ? query.data.data.runs : undefined;
  return (
    <section aria-label="Workflow runs">
      {query.isError ? (
        <p>
          Couldn’t load runs.{" "}
          <button className="underline" onClick={() => void query.refetch()}>
            Retry
          </button>
        </p>
      ) : runs?.length === 0 ? (
        <p>No runs yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table aria-busy={!runs} className="w-full text-left text-xs">
            <thead className="text-muted-foreground">
              <tr>
                {["Source", "Subscriber", "Status", "Time"].map((title) => (
                  <th
                    key={title}
                    scope="col"
                    className="pr-3 pb-2 font-medium last:text-right"
                  >
                    {title}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {!runs ? (
                <TableSkeletonRows columns={4} />
              ) : (
                runs.slice(0, pageSize).map((run) => (
                  <tr key={run.publicId} className="border-t">
                    <td className="py-3 pr-3">
                      {run.broadcast && !run.broadcast.deleted ? (
                        <Link
                          href={
                            broadcastsHref +
                            "/" +
                            encodeURIComponent(run.broadcast.publicId)
                          }
                          prefetch={false}
                          className="underline decoration-border underline-offset-2 hover:decoration-current"
                        >
                          Broadcast · {run.broadcast.name}
                        </Link>
                      ) : run.broadcast ? (
                        `Broadcast · ${run.broadcast.name} (deleted)`
                      ) : (
                        run.workflow?.name
                      )}
                    </td>
                    <td className="py-3 pr-3">
                      {[
                        run.subscriber.email,
                        run.subscriber.name,
                        run.subscriber.externalId,
                      ].find(Boolean) ?? run.subscriber.publicId}
                    </td>
                    <td className="py-3 pr-3 capitalize">{run.status}</td>
                    <td className="py-3 pr-3 text-right tabular-nums">
                      <time dateTime={run.triggeredAt}>
                        {new Date(run.triggeredAt).toLocaleString(undefined, {
                          dateStyle: "medium",
                          timeStyle: "short",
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
        hasNext={(runs?.length ?? 0) > pageSize}
      />
    </section>
  );
}

function Requests({ environment, user }: ActivityProps) {
  const [offset, setOffset] = useState(0);
  const query = useListRequestLogs(
    { limit: pageSize + 1, offset },
    {
      request: { headers: { "x-environment-id": environment } },
      query: {
        enabled: Boolean(environment),
        refetchInterval: offset === 0 ? pollingIntervalMs : false,
        queryKey: ["dashboard", user, environment, "request-logs", offset],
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
      ) : logs?.length === 0 ? (
        <p>{offset ? "No more requests." : "No API requests yet."}</p>
      ) : (
        <div className="overflow-x-auto">
          <table aria-busy={!logs} className="w-full text-left text-xs">
            <caption className="sr-only">API requests, newest first</caption>
            <thead className="text-muted-foreground">
              <tr>
                <th scope="col" className="pr-3 pb-2 font-medium">
                  Method
                </th>
                <th scope="col" className="pr-3 pb-2 font-medium">
                  Endpoint
                </th>
                <th scope="col" className="pr-3 pb-2 font-medium">
                  Status
                </th>
                <th
                  scope="col"
                  aria-sort="descending"
                  className="pb-2 text-right font-medium"
                >
                  Time
                </th>
              </tr>
            </thead>
            <tbody>
              {!logs ? (
                <TableSkeletonRows columns={4} />
              ) : (
                logs.slice(0, pageSize).map((log) => (
                  <tr key={log.publicId} className="border-t">
                    <td className="py-3 pr-3 font-medium">{log.method}</td>
                    <td className="py-3 pr-3 break-all">
                      <code>{log.endpoint}</code>
                    </td>
                    <td
                      className={`py-3 pr-3 tabular-nums ${log.status >= 400 ? "text-amber-700 dark:text-amber-400" : ""}`}
                    >
                      {log.status}
                    </td>
                    <td className="py-3 text-right tabular-nums">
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
