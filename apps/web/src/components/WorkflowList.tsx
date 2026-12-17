import Link from "next/link";
import { useRouter } from "next/router";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import {
  deleteWorkflow,
  getGetWorkflowQueryKey,
  getListWorkflowsQueryKey,
  useCreateWorkflow,
  useDuplicateWorkflow,
  useListWorkflows,
} from "@subscriber.dev/api-client/hooks";

import { TableSkeletonRows } from "~/components/TableSkeletonRows";
import { useErrorToast } from "~/components/Toast";
import { EmptyTableRow } from "./EmptyTableRow";
import { errorMessage } from "./errorMessage";
import { DeleteListItemDialog, ListRowActions } from "./ListRowActions";
import { listCreateClass, ListSearchHeader } from "./ListSearchHeader";
import { StatusPill } from "./StatusPill";

const pageSize = 25;
interface WorkflowListProps {
  workspace: string;
  environment: string;
  user: string;
}

function workflowPath({
  workspace,
  environment,
}: Pick<WorkflowListProps, "workspace" | "environment">) {
  return `/workspaces/${encodeURIComponent(workspace)}/environments/${encodeURIComponent(environment)}/workflows`;
}

export function WorkflowList(props: WorkflowListProps) {
  const showError = useErrorToast();
  const [search, setSearch] = useState("");
  const router = useRouter();
  const cache = useQueryClient();
  const { environment, user } = props;
  const [unopenedDraft, setUnopenedDraft] = useState("");
  const create = useCreateWorkflow<unknown, string>({
    request: { headers: { "x-environment-id": environment } },
    mutation: {
      retry: false,
      onError: (cause) =>
        showError(
          errorMessage(cause, "Couldn’t create workflow. Please try again."),
        ),
      onMutate: () => window.location.pathname,
      onSuccess: async (result, _variables, origin) => {
        if (result.status !== 201) {
          showError("Couldn’t create workflow. Please try again.");
          return;
        }
        void cache.invalidateQueries({
          queryKey: ["dashboard", user, environment, "workflows"],
          refetchType: "none",
        });
        void cache.invalidateQueries({
          queryKey: [environment, ...getListWorkflowsQueryKey()],
        });
        const href =
          workflowPath(props) + "/" + encodeURIComponent(result.data.publicId);
        if (window.location.pathname !== origin) return;
        // A cancelled navigation must not look like a failed create and prompt a second POST.
        const opened = await router.push(href).catch(() => false);
        if (!opened) {
          setUnopenedDraft(href);
          void cache.invalidateQueries({
            queryKey: ["dashboard", user, environment, "workflows"],
          });
        }
      },
    },
  });
  function newWorkflow() {
    if (!environment || create.isPending) return;
    setUnopenedDraft("");
    create.mutate({
      data: {
        name: "Untitled workflow",
        status: "draft",
        steps: [{ type: "email", subject: "", body: "", layout: "default" }],
      },
    });
  }
  return (
    <>
      <ListSearchHeader title="Workflows" setSearch={setSearch}>
        <button
          type="button"
          className={listCreateClass}
          onClick={newWorkflow}
          disabled={!environment || create.isPending}
        >
          {create.isPending ? "Creating…" : "New workflow"}
        </button>
      </ListSearchHeader>
      {unopenedDraft && (
        <p role="status" className="mb-3">
          Workflow created.{" "}
          <a href={unopenedDraft} className="underline">
            Open draft
          </a>
        </p>
      )}
      <WorkflowResults key={search} {...props} search={search} />
    </>
  );
}

function WorkflowResults({
  search,
  workspace,
  environment,
  user,
}: WorkflowListProps & { search: string }) {
  const [offset, setOffset] = useState(0);
  const cache = useQueryClient();
  const [selected, select] = useState<{ publicId: string; name: string }>();
  const router = useRouter();
  async function refresh() {
    await Promise.all([
      cache.invalidateQueries({
        queryKey: ["dashboard", user, environment, "workflows"],
      }),
      cache.invalidateQueries({
        queryKey: [environment, ...getListWorkflowsQueryKey()],
      }),
    ]);
  }
  const showError = useErrorToast();
  const copy = useDuplicateWorkflow({
    request: { headers: { "x-environment-id": environment } },
    mutation: {
      retry: false,
      onSuccess: refresh,
      onError: (cause) =>
        showError(
          errorMessage(
            cause,
            "Couldn’t duplicate this workflow. Check the list before retrying.",
          ),
        ),
    },
  });
  function duplicate(workflowId: string) {
    if (copy.isPending) return;
    const origin = router.asPath;
    copy.mutate(
      { workflowId: encodeURIComponent(workflowId) },
      {
        onSuccess: (result) => {
          if (result.status !== 201) return;
          if (router.asPath === origin)
            void router.push(
              workflowPath({ workspace, environment }) +
                "/" +
                encodeURIComponent(result.data.publicId),
            );
        },
      },
    );
  }
  const result = useListWorkflows(
    { limit: pageSize + 1, offset, q: search || undefined },
    {
      request: { headers: { "x-environment-id": environment } },
      query: {
        enabled: Boolean(environment),
        queryKey: ["dashboard", user, environment, "workflows", search, offset],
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
      <table aria-busy={!rows} className="w-full table-fixed text-left text-xs">
        <caption className="sr-only">Workflows in this environment</caption>
        <thead className="text-muted-foreground">
          <tr>
            <th scope="col" className="pb-2 pl-3 font-medium">
              Workflow
            </th>
            <th scope="col" className="w-24 pr-3 pb-2 text-right font-medium">
              Status
            </th>
            <th
              scope="col"
              className="hidden w-44 pr-3 pb-2 text-right font-medium lg:table-cell"
            >
              Last triggered
            </th>
            <th scope="col" className="w-14 pr-3">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {!rows ? (
            <TableSkeletonRows columns={4} twoLines hidePenultimateOnSmall />
          ) : !rows.length ? (
            <EmptyTableRow
              columns={4}
              label="workflows"
              searching={Boolean(search)}
            />
          ) : (
            rows.slice(0, pageSize).map((row) => {
              const lastTriggered = row.lastTriggeredAt ? (
                <time dateTime={row.lastTriggeredAt}>
                  {new Date(row.lastTriggeredAt).toLocaleString(undefined, {
                    dateStyle: "medium",
                    timeStyle: "short",
                  })}
                </time>
              ) : (
                "Never"
              );
              const url =
                workflowPath({ workspace, environment }) +
                "/" +
                encodeURIComponent(row.publicId);
              return (
                <tr
                  key={row.publicId}
                  className="relative border-t transition-colors focus-within:bg-border/40 hover:bg-border/40"
                >
                  <td className="py-3 pl-3 wrap-anywhere">
                    <Link
                      href={url}
                      className="cursor-pointer text-left after:absolute after:inset-0"
                    >
                      {row.name}
                    </Link>

                    <div className="text-muted-foreground">
                      {row.steps.length}{" "}
                      {row.steps.length === 1 ? "step" : "steps"} ·{" "}
                      {row.triggers.length
                        ? row.triggers
                            .map(
                              (trigger) =>
                                [
                                  trigger.source,
                                  trigger.label || trigger.event,
                                ].join(" · ") +
                                (trigger.active ? "" : " (disconnected)"),
                            )
                            .join(", ")
                        : "API · " + row.key}
                    </div>
                    <div className="text-muted-foreground lg:hidden">
                      Last triggered · {lastTriggered}
                    </div>
                  </td>
                  <td className="py-3 pr-3 text-right capitalize">
                    <StatusPill status={row.status} />
                  </td>
                  <td className="hidden py-3 pr-3 text-right whitespace-nowrap tabular-nums lg:table-cell">
                    {lastTriggered}
                  </td>
                  <td className="px-3 text-right">
                    <ListRowActions
                      name={row.name}
                      url={url}
                      copying={copy.isPending}
                      onDuplicate={() => duplicate(row.publicId)}
                      onDelete={() => select(row)}
                    />
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
      {selected && (
        <DeleteListItemDialog
          resource="workflow"
          name={selected.name}
          onClose={() => select(undefined)}
          onDelete={async () => {
            await deleteWorkflow(encodeURIComponent(selected.publicId), {
              headers: { "x-environment-id": environment },
            });
            cache.removeQueries({
              queryKey: [
                environment,
                ...getGetWorkflowQueryKey(selected.publicId),
              ],
            });
            if (offset > 0 && rows?.length === 1) setOffset(offset - pageSize);
            await refresh();
          }}
        />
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
