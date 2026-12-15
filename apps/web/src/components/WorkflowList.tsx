import Link from "next/link";
import { useState } from "react";

import { useListWorkflows } from "@subscriber.dev/api-client/hooks";

import { TableSkeletonRows } from "~/components/TableSkeletonRows";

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
        enabled: Boolean(environment),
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
  const rows =
    result.data?.status === 200 ? result.data.data.workflows : undefined;
  return (
    <>
      {!rows || rows.length ? (
        <table aria-busy={!rows} className="w-full text-left text-xs">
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
            {!rows ? (
              <TableSkeletonRows columns={2} twoLines />
            ) : (
              rows.slice(0, pageSize).map((row) => (
                <tr key={row.publicId} className="border-t">
                  <td className="py-3">
                    <Link
                      href={`/workspaces/${encodeURIComponent(workspace)}/environments/${encodeURIComponent(environment)}/workflows/${encodeURIComponent(row.publicId)}`}
                      className="underline underline-offset-2"
                    >
                      {row.name}
                    </Link>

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
              ))
            )}
          </tbody>
        </table>
      ) : (
        <p>{offset ? "No more workflows." : "No workflows yet."}</p>
      )}
      {(offset > 0 || (rows?.length ?? 0) > pageSize) && (
        <nav aria-label="Workflow pages" className="mt-4 flex gap-4 text-xs">
          {offset > 0 && (
            <button
              className="underline"
              onClick={() => setOffset(offset - pageSize)}
            >
              Previous
            </button>
          )}
          {(rows?.length ?? 0) > pageSize && (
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
