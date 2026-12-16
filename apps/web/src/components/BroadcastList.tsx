import Link from "next/link";
import { useRouter } from "next/router";
import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";

import type { ListEnvironmentBroadcastsResponseDtoBroadcastsItem as Broadcast } from "@subscriber.dev/api-client/hooks";
import {
  createBroadcast,
  deleteBroadcast,
  getBroadcast,
  useListBroadcasts,
} from "@subscriber.dev/api-client/hooks";

import { TableSkeletonRows } from "~/components/TableSkeletonRows";
import { useErrorToast } from "~/components/Toast";
import { errorMessage } from "./errorMessage";
import { DeleteListItemDialog, ListRowActions } from "./ListRowActions";
import { listCreateClass, ListSearchHeader } from "./ListSearchHeader";

const pageSize = 25;

export function BroadcastList({
  href,
  environment,
  user,
}: {
  href: string;
  environment: string;
  user: string;
}) {
  const [search, setSearch] = useState("");
  const [selected, select] = useState<Broadcast>();
  const cache = useQueryClient();
  return (
    <>
      <ListSearchHeader title="Broadcasts" setSearch={setSearch}>
        {environment ? (
          <Link className={listCreateClass} href={href + "/new"}>
            New broadcast
          </Link>
        ) : (
          <button disabled className={listCreateClass}>
            New broadcast
          </button>
        )}
      </ListSearchHeader>
      <BroadcastResults
        key={search}
        environment={environment}
        user={user}
        href={href}
        onDelete={select}
        search={search}
      />
      {selected && (
        <DeleteListItemDialog
          resource="broadcast"
          name={selected.name}
          onClose={() => select(undefined)}
          onDelete={async () => {
            await deleteBroadcast(encodeURIComponent(selected.publicId), {
              headers: { "x-environment-id": environment },
            });
            await cache.invalidateQueries({
              queryKey: ["dashboard", user, environment, "recent-broadcasts"],
            });
          }}
        />
      )}
    </>
  );
}

function BroadcastResults({
  href,
  environment,
  user,
  search,
  onDelete,
}: {
  href: string;
  environment: string;
  user: string;
  search: string;
  onDelete: (broadcast: Broadcast) => void;
}) {
  const [offset, setOffset] = useState(0);
  const copyKeys = useRef(new Map<string, string>());
  const [copying, setCopying] = useState(false);
  const showError = useErrorToast();
  const router = useRouter();
  const cache = useQueryClient();
  async function duplicate(id: string) {
    if (copying) return;
    setCopying(true);
    const request = { headers: { "x-environment-id": environment } };
    const origin = router.asPath;
    try {
      const source = await getBroadcast(encodeURIComponent(id), request);
      if (
        source.status !== 200 ||
        source.data.body === null ||
        source.data.subject === null
      ) {
        showError(
          "The original email content is unavailable for this broadcast.",
        );
        return;
      }
      const {
        name,
        audience,
        layout,
        previewText,
        fromName,
        replyTo,
        sendOverHours,
      } = source.data;
      const sourceKey = JSON.stringify([environment, id, source.data.revision]);
      const idempotencyKey =
        copyKeys.current.get(sourceKey) ?? crypto.randomUUID();
      copyKeys.current.set(sourceKey, idempotencyKey);
      const copy = await createBroadcast(
        {
          idempotencyKey,
          name: ("Copy of " + name).slice(0, 255),
          subject: source.data.subject,
          body: source.data.body,
          audience,
          layout: layout ?? "default",
          previewText: previewText ?? undefined,
          fromName: fromName ?? undefined,
          replyTo: replyTo ?? undefined,
          sendOverHours,
          send: false,
        },
        request,
      );
      if (copy.status !== 201) {
        showError("Couldn’t duplicate this broadcast.");
        return;
      }
      copyKeys.current.delete(sourceKey);
      await cache.invalidateQueries({
        queryKey: ["dashboard", user, environment, "recent-broadcasts"],
      });
      if (router.asPath === origin)
        await router.push(href + "/" + encodeURIComponent(copy.data.publicId));
    } catch (cause) {
      showError(
        errorMessage(
          cause,
          "Couldn’t duplicate this broadcast. Check your drafts before trying again.",
        ),
      );
    } finally {
      setCopying(false);
    }
  }
  const result = useListBroadcasts(
    { limit: pageSize + 1, offset, q: search || undefined },
    {
      request: { headers: { "x-environment-id": environment } },
      query: {
        enabled: Boolean(environment),
        refetchInterval: ({ state }) =>
          state.data?.status === 200 &&
          state.data.data.broadcasts.some(
            (row) => row.status === "pending" || row.status === "queued",
          )
            ? 10000
            : false,
        queryKey: [
          "dashboard",
          user,
          environment,
          "recent-broadcasts",
          search,
          offset,
        ],
      },
    },
  );
  if (result.isError)
    return (
      <p>
        Couldn’t load broadcasts.{" "}
        <button className="underline" onClick={() => void result.refetch()}>
          Retry
        </button>
      </p>
    );
  const rows =
    result.data?.status === 200 ? result.data.data.broadcasts : undefined;
  return (
    <>
      {copying && (
        <p role="status" className="mb-3 text-xs">
          Creating draft…
        </p>
      )}
      {!rows || rows.length ? (
        <table
          aria-busy={!rows}
          className="w-full table-fixed text-left text-xs"
        >
          <caption className="sr-only">Broadcasts, newest first</caption>
          <thead className="text-muted-foreground">
            <tr>
              <th scope="col" className="pb-2 pl-3 font-medium">
                Broadcast
              </th>
              <th
                scope="col"
                aria-sort="descending"
                className="pb-2 pl-4 text-right font-medium"
              >
                Date created
              </th>
              <th scope="col" className="w-14 pr-3">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {!rows ? (
              <TableSkeletonRows columns={3} twoLines />
            ) : (
              rows.slice(0, pageSize).map((row) => {
                const draft = row.status === "draft";
                const canDelete =
                  draft ||
                  ["completed", "failed", "cancelled"].includes(row.status);
                const url = href + "/" + encodeURIComponent(row.publicId);
                return (
                  <tr
                    key={row.publicId}
                    className="relative border-t transition-colors focus-within:bg-border/40 hover:bg-border/40"
                  >
                    <td className="py-3 pl-3 break-all">
                      <Link
                        aria-label={`${draft ? "Edit" : "View"} ${row.name}`}
                        href={url}
                        className="cursor-pointer text-left after:absolute after:inset-0"
                      >
                        {row.name}
                      </Link>
                      <div className="text-muted-foreground">
                        <span className="capitalize">{row.status}</span>
                        {row.matchedCount !== null &&
                          ` · ${row.matchedCount.toLocaleString()} matched`}
                      </div>
                    </td>
                    <td className="py-3 pl-4 text-right">
                      <time dateTime={row.createdAt}>
                        {new Date(row.createdAt).toLocaleString(undefined, {
                          dateStyle: "medium",
                          timeStyle: "short",
                        })}
                      </time>
                    </td>
                    <td className="px-3 text-right">
                      <ListRowActions
                        name={row.name}
                        url={url}
                        editable={draft}
                        copying={copying}
                        onDuplicate={() => void duplicate(row.publicId)}
                        onDelete={canDelete ? () => onDelete(row) : undefined}
                      />
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      ) : (
        <p>
          {offset
            ? "No more broadcasts."
            : search
              ? "No broadcasts match your search."
              : "No broadcasts in this environment yet."}
        </p>
      )}
      {(offset > 0 || (rows?.length ?? 0) > pageSize) && (
        <nav aria-label="Broadcast pages" className="mt-4 flex gap-4 text-xs">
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
