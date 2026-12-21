import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/router";
import { Menu, MenuButton, MenuItem, MenuItems } from "@headlessui/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { TbDots, TbEdit, TbTrash } from "react-icons/tb";
import { twMerge } from "tailwind-merge";

import {
  subscriberImportHistory,
  useGetSubscriberDetails,
  useListSubscribers,
} from "@subscriber.dev/api-client/hooks";

import type { SubscriberAction } from "./SubscriberDialog";
import { TableSkeletonRows } from "~/components/TableSkeletonRows";
import { EmptyTableRow } from "./EmptyTableRow";
import { ListsPanel, useLists } from "./Lists";
import { listCreateClass, ListSearchHeader } from "./ListSearchHeader";
import { monoStack } from "./Marketing";
import { menuContentClass, menuItemClass } from "./menuStyles";
import { SubscriberDialog } from "./SubscriberDialog";

const SubscriberImport = dynamic(() => import("./SubscriberImport"));
const pageSize = 25;

export function SubscriberList({
  href,
  subscriberId,
  activity,
  environment,
  user,
  workspace,
}: {
  environment: string;
  user: string;
  workspace: string;
  href: string;
  subscriberId?: string;
  activity: boolean;
}) {
  const [search, setSearch] = useState("");
  const [importing, setImporting] = useState(false);
  const [localAction, setAction] = useState<SubscriberAction | null>(null);
  const cache = useQueryClient();
  const router = useRouter();
  const lists = useLists({ user, environment });
  const listDetail = router.pathname.endsWith("/subscribers/lists/[listId]");
  const listMode = listDetail || router.pathname.endsWith("/subscribers/lists");
  const listId =
    listDetail && typeof router.query.listId === "string"
      ? router.query.listId
      : "";
  const selectedList = lists.data?.find((l) => l.publicId === listId);
  const listStatus =
    router.query.status === "unsubscribed" ? "unsubscribed" : "subscribed";
  const listHref = href + "/lists";
  const history = useQuery({
    queryKey: ["dashboard", user, environment, "imports"],
    enabled: !!environment,
    queryFn: async ({ signal }) =>
      (
        await subscriberImportHistory({
          signal,
          headers: { "x-environment-id": environment },
        })
      ).data.imports,
    refetchInterval: (query) =>
      ["uploading", "checking", "importing"].includes(
        query.state.data?.[0]?.status ?? "",
      )
        ? 2500
        : false,
    retry: 1,
  });
  const refresh = useCallback(async () => {
    await Promise.all(
      [
        [environment, "subscribers"],
        [environment, "lists"],
        [environment, "tags"],
        [environment, "subscriber-activity"],
        [environment, "analytics"],
        [workspace, "billing"],
      ].map((parts) =>
        cache.invalidateQueries({
          queryKey: ["dashboard", user, ...parts],
        }),
      ),
    );
  }, [cache, environment, user, workspace]);
  const latest = history.data?.[0];
  const lastImport = useRef("");
  useEffect(() => {
    if (!latest) return;
    const signature = latest.publicId + latest.status;
    if (
      lastImport.current !== signature &&
      latest.processed > 0 &&
      latest.status !== "importing"
    )
      void refresh();
    lastImport.current = signature;
  }, [latest, refresh]);
  const openedFromList = useRef<string | null>(null);
  const detail = useGetSubscriberDetails(
    encodeURIComponent(subscriberId ?? ""),
    {
      request: { headers: { "x-environment-id": environment } },
      query: {
        enabled: Boolean(environment && subscriberId),
        queryKey: ["dashboard", user, environment, "subscriber", subscriberId],
        retry: false,
        gcTime: 0,
        refetchOnWindowFocus: false,
      },
    },
  );
  const selected =
    detail.data?.status === 200 &&
    detail.data.data.subscriber.publicId === subscriberId
      ? detail.data.data
      : undefined;
  const action: SubscriberAction | null = subscriberId
    ? selected
      ? {
          kind: "edit",
          subscriber: selected.subscriber,
          tags: selected.subscriber.tags,
          subscribed: selected.preferences?.email,
        }
      : {
          kind: "pending",
          failed: detail.isError || detail.isSuccess,
          retry: () => void detail.refetch(),
        }
    : localAction;
  function close() {
    if (!subscriberId) {
      setAction(null);
      return;
    }
    // A shared link may have an unrelated page behind it in browser history.
    if (openedFromList.current === subscriberId) router.back();
    else void router.replace(href, undefined, { scroll: false });
  }
  return (
    <>
      <ListSearchHeader
        key={listId + String(listMode)}
        title="Subscribers"
        setSearch={setSearch}
      >
        {(!listMode || selectedList) && (
          <div className="flex shrink-0 items-center gap-2">
            <button
              className="shrink-0 rounded-md border px-3 py-2 text-xs hover:bg-border/40"
              disabled={!environment}
              onClick={() => setImporting(true)}
            >
              {latest?.status === "ready"
                ? "Review import"
                : latest?.status === "importing"
                  ? "Importing…"
                  : latest?.status === "checking"
                    ? "Checking…"
                    : "Import"}
            </button>
            {!listMode && (
              <button
                className={listCreateClass}
                disabled={!environment}
                onClick={() => setAction({ kind: "add" })}
              >
                Add subscriber
              </button>
            )}
          </div>
        )}
      </ListSearchHeader>
      <nav
        aria-label="Subscribers"
        className="mb-6 flex gap-5 border-b text-xs"
      >
        {(["All subscribers", "Lists"] as const).map((label, i) => (
          <Link
            key={label}
            href={i ? listHref : href}
            onClick={() => setSearch("")}
            aria-current={!!i === listMode ? "page" : undefined}
            className={
              "border-b px-1 pb-3 " +
              (!!i === listMode
                ? "border-foreground font-medium"
                : "border-transparent text-muted-foreground hover:text-foreground")
            }
          >
            {label}
          </Link>
        ))}
      </nav>
      {listMode &&
        (listId && !selectedList ? (
          <p className="text-xs">
            {lists.isPending ? "Loading list…" : "This list is unavailable."}
          </p>
        ) : (
          <ListsPanel
            user={user}
            environment={environment}
            search={search}
            detail={selectedList}
            href={listHref}
            onOpen={() => setSearch("")}
          />
        ))}
      {selectedList && (
        <div className="mb-4 flex items-center gap-4 text-xs">
          <Link
            href={listHref}
            className="text-muted-foreground hover:underline"
            onClick={() => setSearch("")}
          >
            ← Lists
          </Link>
          <select
            aria-label="Subscription status"
            className="rounded border bg-background px-2 py-1"
            value={listStatus}
            onChange={(e) =>
              void router.replace(
                listHref +
                  "/" +
                  encodeURIComponent(listId) +
                  (e.target.value === "unsubscribed"
                    ? "?status=unsubscribed"
                    : ""),
              )
            }
          >
            <option value="subscribed">Subscribed</option>
            <option value="unsubscribed">Unsubscribed</option>
          </select>
        </div>
      )}
      {(!listMode || selectedList) && (
        <SubscriberResults
          listId={selectedList?.publicId}
          listStatus={listStatus}
          key={JSON.stringify([search, listId, listStatus])}
          environment={environment}
          user={user}
          href={href}
          onOpen={(id) => {
            openedFromList.current = id;
          }}
          onAction={setAction}
          search={search}
        />
      )}
      {importing && !action && (
        <SubscriberImport
          user={user}
          initialList={selectedList?.publicId}
          key={environment}
          environment={environment}
          history={history.data}
          unavailable={history.isError}
          reload={async () => {
            await history.refetch();
          }}
          onClose={() => setImporting(false)}
        />
      )}
      {action && (
        <SubscriberDialog
          key={JSON.stringify([action.kind, subscriberId])}
          action={action}
          activity={activity}
          subscribersHref={href}
          user={user}
          environment={environment}
          onClose={close}
          onSaved={refresh}
        />
      )}
    </>
  );
}

function SubscriberResults({
  listId,
  listStatus,
  href,
  onOpen,
  environment,
  user,
  search,
  onAction,
}: {
  environment: string;
  user: string;
  search: string;
  listId?: string;
  listStatus: "subscribed" | "unsubscribed";
  href: string;
  onOpen: (id: string) => void;
  onAction: (action: SubscriberAction) => void;
}) {
  const [offset, setOffset] = useState(0);
  const result = useListSubscribers(
    {
      listId,
      listStatus: listId ? listStatus : undefined,
      limit: pageSize + 1,
      offset,
      q: search || undefined,
    },
    {
      request: { headers: { "x-environment-id": environment } },
      query: {
        enabled: Boolean(environment),
        queryKey: [
          "dashboard",
          user,
          environment,
          "subscribers",
          listId,
          listStatus,
          search,
          offset,
        ],
      },
    },
  );
  if (result.isError)
    return (
      <p>
        Couldn’t load subscribers.{" "}
        <button className="underline" onClick={() => void result.refetch()}>
          Retry
        </button>
      </p>
    );
  const rows =
    result.data?.status === 200 ? result.data.data.subscribers : undefined;
  return (
    <>
      <table aria-busy={!rows} className="w-full table-fixed text-left text-xs">
        <caption className="sr-only">Subscribers, newest first</caption>
        <thead className="text-muted-foreground">
          <tr>
            <th scope="col" className="pb-2 pl-3 font-medium">
              Subscriber
            </th>
            <th
              scope="col"
              aria-sort="descending"
              className="pb-2 pl-4 text-right font-medium"
            >
              Date added
            </th>
            <th scope="col" className="w-14 pr-3">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {!rows ? (
            <TableSkeletonRows columns={3} twoLines />
          ) : !rows.length ? (
            <EmptyTableRow
              columns={3}
              label="subscribers"
              searching={Boolean(search)}
            />
          ) : (
            rows.slice(0, pageSize).map((row) => {
              const link = {
                href: href + "/" + encodeURIComponent(row.publicId),
                prefetch: false,
                scroll: false,
                onNavigate: () => onOpen(row.publicId),
              };
              const name =
                row.name ??
                [row.firstName, row.lastName].filter(Boolean).join(" ");
              const contact = row.email ?? row.phone ?? row.externalId;
              return (
                <tr
                  key={row.publicId}
                  className="relative border-t transition-colors focus-within:bg-border/40 hover:bg-border/40"
                >
                  <td className="py-3 pl-3 break-all">
                    <Link
                      {...link}
                      aria-label={`Edit ${[name, contact].find(Boolean) ?? row.publicId}`}
                      className="cursor-pointer text-left after:absolute after:inset-0"
                    >
                      {name || (contact ?? row.publicId)}
                    </Link>
                    {name && contact && (
                      <div className="text-muted-foreground">{contact}</div>
                    )}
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
                        aria-label={`Actions for ${[contact, name].find(Boolean) ?? row.publicId}`}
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
                          <Link {...link} className={menuItemClass}>
                            <TbEdit size={14} aria-hidden="true" />
                            Edit
                          </Link>
                        </MenuItem>
                        <MenuItem>
                          <button
                            type="button"
                            className={menuItemClass}
                            onClick={() =>
                              onAction({ kind: "delete", subscriber: row })
                            }
                          >
                            <TbTrash size={14} aria-hidden="true" />
                            Delete
                          </button>
                        </MenuItem>
                      </MenuItems>
                    </Menu>
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
      {(offset > 0 || (rows?.length ?? 0) > pageSize) && (
        <nav aria-label="Subscriber pages" className="mt-4 flex gap-4 text-xs">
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
