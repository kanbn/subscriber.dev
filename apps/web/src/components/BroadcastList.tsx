import Link from "next/link";
import { useRouter } from "next/router";
import {
  Dialog,
  DialogPanel,
  DialogTitle,
  Menu,
  MenuButton,
  MenuItem,
  MenuItems,
} from "@headlessui/react";
import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { TbCopy, TbDots, TbEdit, TbEye, TbTrash } from "react-icons/tb";
import { twMerge } from "tailwind-merge";

import type { ListEnvironmentBroadcastsResponseDtoBroadcastsItem as Broadcast } from "@subscriber.dev/api-client/hooks";
import {
  createBroadcast,
  deleteBroadcast,
  getBroadcast,
  useListBroadcasts,
} from "@subscriber.dev/api-client/hooks";

import { TableSkeletonRows } from "~/components/TableSkeletonRows";
import { ListSearchHeader } from "./ListSearchHeader";
import { monoStack } from "./Marketing";
import { menuContentClass, menuItemClass } from "./menuStyles";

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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function remove() {
    if (!selected || busy) return;
    setBusy(true);
    setError("");
    try {
      await deleteBroadcast(encodeURIComponent(selected.publicId), {
        headers: { "x-environment-id": environment },
      });
      await cache.invalidateQueries({
        queryKey: ["dashboard", user, environment, "recent-broadcasts"],
      });
      select(undefined);
    } catch {
      setError(
        "Couldn’t delete this broadcast. Check its status and try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  const cache = useQueryClient();
  return (
    <>
      <ListSearchHeader title="Broadcasts" setSearch={setSearch}>
        {environment && (
          <Link
            className="shrink-0 rounded-md border px-3 py-2 text-xs"
            href={href + "/new"}
          >
            New broadcast
          </Link>
        )}
      </ListSearchHeader>
      <BroadcastResults
        key={search}
        environment={environment}
        user={user}
        href={href}
        onDelete={(row) => {
          setError("");
          select(row);
        }}
        search={search}
      />
      <Dialog
        open={!!selected}
        onClose={() => {
          if (!busy) select(undefined);
        }}
        className="relative z-50"
      >
        <div className="fixed inset-0 bg-black/40" aria-hidden="true" />
        <div className="fixed inset-0 grid place-items-center">
          <DialogPanel
            style={{ fontFamily: monoStack }}
            className="w-[min(26rem,92vw)] space-y-4 rounded-lg border bg-background p-5 text-xs shadow-lg"
          >
            <DialogTitle className="text-sm font-semibold">
              Delete broadcast
            </DialogTitle>
            <p className="break-words">
              Delete “{selected?.name}” from this environment?
            </p>
            {error && (
              <p role="alert" className="text-red-600">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button
                className="rounded-md border px-3 py-2"
                disabled={busy}
                onClick={() => select(undefined)}
              >
                Cancel
              </button>
              <button
                className="rounded-md bg-red-700 px-3 py-2 text-white"
                disabled={busy}
                onClick={() => void remove()}
              >
                {busy ? "Deleting…" : "Delete"}
              </button>
            </div>
          </DialogPanel>
        </div>
      </Dialog>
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
  const [copyError, setCopyError] = useState("");
  const router = useRouter();
  const cache = useQueryClient();
  async function duplicate(id: string) {
    if (copying) return;
    setCopying(true);
    setCopyError("");
    const request = { headers: { "x-environment-id": environment } };
    const origin = router.asPath;
    try {
      const source = await getBroadcast(encodeURIComponent(id), request);
      if (
        source.status !== 200 ||
        source.data.body === null ||
        source.data.subject === null
      ) {
        setCopyError(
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
        setCopyError("Couldn’t duplicate this broadcast.");
        return;
      }
      copyKeys.current.delete(sourceKey);
      await cache.invalidateQueries({
        queryKey: ["dashboard", user, environment, "recent-broadcasts"],
      });
      if (router.asPath === origin)
        await router.push(href + "/" + encodeURIComponent(copy.data.publicId));
    } catch {
      setCopyError(
        "Couldn’t duplicate this broadcast. Check your drafts before trying again.",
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
      {copyError && (
        <p role="alert" className="mb-3 text-xs text-red-600">
          {copyError}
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
                      <Menu>
                        <MenuButton
                          aria-label={`Actions for ${row.name}`}
                          className="relative z-10 inline-grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-border/60 hover:text-foreground"
                        >
                          <TbDots size={16} aria-hidden="true" />
                        </MenuButton>
                        <MenuItems
                          style={{ fontFamily: monoStack }}
                          anchor="bottom end"
                          className={twMerge(
                            menuContentClass,
                            "w-40 [--anchor-gap:4px]",
                          )}
                        >
                          <MenuItem>
                            <Link
                              className={twMerge(menuItemClass, "text-[13px]")}
                              href={url}
                            >
                              {draft ? (
                                <TbEdit size={14} />
                              ) : (
                                <TbEye size={14} />
                              )}
                              {draft ? "Edit" : "View"}
                            </Link>
                          </MenuItem>
                          <MenuItem disabled={copying}>
                            <button
                              type="button"
                              className={twMerge(menuItemClass, "text-[13px]")}
                              disabled={copying}
                              onClick={() => void duplicate(row.publicId)}
                            >
                              <TbCopy size={14} />
                              Duplicate
                            </button>
                          </MenuItem>
                          {canDelete && (
                            <MenuItem>
                              <button
                                className={twMerge(
                                  menuItemClass,
                                  "text-[13px]",
                                )}
                                onClick={() => onDelete(row)}
                              >
                                <TbTrash size={14} />
                                Delete
                              </button>
                            </MenuItem>
                          )}
                        </MenuItems>
                      </Menu>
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
