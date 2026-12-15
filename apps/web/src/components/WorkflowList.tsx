import Link from "next/link";
import { useState } from "react";

import { useListWorkflows } from "@subscriber.dev/api-client/hooks";

const pageSize = 25;
export function WorkflowList({
  workspace,
  environment,
  user,
}: {
  workspace: string;
  environment: string;
  user: string;
}) {
  const [offset, setOffset] = useState(0);
  const result = useListWorkflows(
    { limit: pageSize + 1, offset },
    {
      request: { headers: { "x-environment-id": environment } },
      query: {
        queryKey: ["dashboard", user, environment, "workflows", offset],
      },
    },
  );
  if (result.isError)
    return (
      <p>
        Couldn’t load workflows.{" "}
        <button className="underline" onClick={() => void result.refetch()}>
          Retry
        </button>
      </p>
    );
  if (result.data?.status !== 200) return <p>Loading workflows…</p>;
  const rows = result.data.data.workflows;
  return (
    <>
      {rows.length ? (
        <table className="w-full text-left text-xs">
          <caption className="sr-only">Workflows in this environment</caption>
          <thead className="text-muted-foreground">
            <tr>
              <th scope="col" className="pb-2 font-medium">
                Workflow
              </th>
              <th scope="col" className="pb-2 pl-4 text-right font-medium">
                Status
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, pageSize).map((row) => (
              <tr key={row.publicId} className="border-t">
                <td className="py-3">
                  {row.steps.some((step) => step.type === "email") ? (
                    <Link
                      href={`/workspaces/${encodeURIComponent(workspace)}/environments/${encodeURIComponent(environment)}/workflows/${encodeURIComponent(row.publicId)}`}
                      className="underline underline-offset-2"
                    >
                      {row.name}
                    </Link>
                  ) : (
                    row.name
                  )}
                  <div className="text-muted-foreground">
                    <span className="capitalize">{row.type}</span> ·{" "}
                    {row.steps.length}{" "}
                    {row.steps.length === 1 ? "step" : "steps"}
                  </div>
                </td>
                <td className="py-3 pl-4 text-right capitalize">
                  {row.status}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p>{offset ? "No more workflows." : "No workflows yet."}</p>
      )}
      {(offset > 0 || rows.length > pageSize) && (
        <nav aria-label="Workflow pages" className="mt-4 flex gap-4 text-xs">
          {offset > 0 && (
            <button
              className="underline"
              onClick={() => setOffset(offset - pageSize)}
            >
              Previous
            </button>
          )}
          {rows.length > pageSize && (
            <button
              className="underline"
              onClick={() => setOffset(offset + pageSize)}
            >
              Next
            </button>
          )}
        </nav>
      )}
    </>
  );
}
