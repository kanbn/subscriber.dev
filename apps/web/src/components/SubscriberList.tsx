import Link from "next/link";
import { useRouter } from "next/router";
import { Menu, MenuButton, MenuItem, MenuItems } from "@headlessui/react";
import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { TbDots, TbEdit, TbTrash } from "react-icons/tb";
import { twMerge } from "tailwind-merge";

import { useListSubscribers } from "@subscriber.dev/api-client/hooks";

import type { SubscriberAction } from "./SubscriberDialog";
import { TableSkeletonRows } from "~/components/TableSkeletonRows";
import { listCreateClass, ListSearchHeader } from "./ListSearchHeader";
import { menuContentClass, menuItemClass } from "./menuStyles";
import { SubscriberDialog } from "./SubscriberDialog";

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
  const [localAction, setAction] = useState<SubscriberAction | null>(null);
  const cache = useQueryClient();
  const router = useRouter();
  const openedFromList = useRef<string | null>(null);
  // Public IDs are customer-defined and can collide with collection paths like /tags.
  const detail = useListSubscribers(
    { publicId: subscriberId, limit: 1 },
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
    detail.data?.status === 200
      ? detail.data.data.subscribers.find(
          (row) => row.publicId === subscriberId,
        )
      : undefined;
  const action: SubscriberAction | null = subscriberId
    ? selected
      ? { kind: "edit", subscriber: selected }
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
      <ListSearchHeader title="Subscribers" setSearch={setSearch}>
        <button
          className={listCreateClass}
          disabled={!environment}
          onClick={() => setAction({ kind: "add" })}
        >
          Add subscriber
        </button>
      </ListSearchHeader>
      <SubscriberResults
        key={search}
        environment={environment}
        user={user}
        href={href}
        onOpen={(id) => {
          openedFromList.current = id;
        }}
        onAction={setAction}
        search={search}
      />
      {action && (
        <SubscriberDialog
          key={subscriberId ?? action.kind}
          action={action}
          activity={activity}
          subscribersHref={href}
          user={user}
          environment={environment}
          onClose={close}
          onSaved={async () => {
            await Promise.all(
              [
                [environment, "subscribers"],
                [environment, "analytics"],
                [workspace, "billing"],
              ].map((parts) =>
                cache.invalidateQueries({
                  queryKey: ["dashboard", user, ...parts],
                }),
              ),
            );
          }}
        />
      )}
    </>
  );
}

function SubscriberResults({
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
  href: string;
  onOpen: (id: string) => void;
  onAction: (action: SubscriberAction) => void;
}) {
  const [offset, setOffset] = useState(0);
  const result = useListSubscribers(
    { limit: pageSize + 1, offset, q: search || undefined },
    {
      request: { headers: { "x-environment-id": environment } },
      query: {
        enabled: Boolean(environment),
        queryKey: [
          "dashboard",
          user,
          environment,
          "subscribers",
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
      {!rows || rows.length ? (
        <table
          aria-busy={!rows}
          className="w-full table-fixed text-left text-xs"
        >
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
      ) : (
        <p>
          {offset
            ? "No more subscribers."
            : search
              ? "No subscribers match your search."
              : "No subscribers in this environment yet."}
        </p>
      )}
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
