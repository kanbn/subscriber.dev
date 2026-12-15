import { useListWorkflowRuns } from "@subscriber.dev/api-client/hooks";

import { TableSkeletonRows } from "~/components/TableSkeletonRows";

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
    <section aria-labelledby="recent-runs" className="pt-4 pb-8">
      <h2 id="recent-runs" className="mb-3 font-semibold">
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
      ) : (
        <table aria-busy={!runs} className="w-full text-left text-xs">
          <thead className="text-muted-foreground">
            <tr>
              <th scope="col" className="pb-2 font-medium">
                Subscriber
              </th>
              <th scope="col" className="px-3 pb-2 font-medium">
                Run status
              </th>
              <th
                scope="col"
                aria-sort="descending"
                className="pb-2 text-right font-medium"
              >
                Triggered
              </th>
            </tr>
          </thead>
          <tbody>
            {!runs ? (
              <TableSkeletonRows columns={3} />
            ) : (
              runs.map((run) => (
                <tr key={run.publicId} className="border-t align-top">
                  <td className="py-3">
                    <details>
                      <summary className="cursor-pointer break-all">
                        {run.subscriber.email ||
                          run.subscriber.name ||
                          run.subscriber.externalId ||
                          run.subscriber.publicId}
                      </summary>
                      {run.steps.length ? (
                        <ol
                          aria-label="Step outcomes"
                          className="mt-2 list-decimal space-y-1 pl-5"
                        >
                          {run.steps.map((step) => (
                            <li key={step.stepOrder}>
                              {step.type} · {step.status}
                              {step.bounceType &&
                                ` (${step.bounceType} bounce)`}
                              {step.errorMessage && (
                                <div className="break-words text-muted-foreground">
                                  {step.errorMessage}
                                </div>
                              )}
                            </li>
                          ))}
                        </ol>
                      ) : (
                        <p className="mt-2">No steps recorded.</p>
                      )}
                    </details>
                  </td>
                  <td className="px-3 py-3 capitalize">{run.status}</td>
                  <td className="py-3 text-right tabular-nums">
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
      )}
    </section>
  );
}
