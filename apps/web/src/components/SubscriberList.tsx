import { useState } from "react";

import { useListSubscribers } from "@subscriber.dev/api-client/hooks";

import { ListSearchHeader } from "./ListSearchHeader";

const pageSize = 25;

export function SubscriberList({
  environment,
  user,
}: {
  environment: string;
  user: string;
}) {
  const [search, setSearch] = useState("");
  return (
    <>
      <ListSearchHeader title="Subscribers" setSearch={setSearch} />
      <SubscriberResults
        key={search}
        environment={environment}
        user={user}
        search={search}
      />
    </>
  );
}

function SubscriberResults({
  environment,
  user,
  search,
}: {
  environment: string;
  user: string;
  search: string;
}) {
  const [offset, setOffset] = useState(0);
  const result = useListSubscribers(
    { limit: pageSize + 1, offset, q: search || undefined },
    {
      request: { headers: { "x-environment-id": environment } },
      query: {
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
  if (result.data?.status !== 200) return <p>Loading subscribers…</p>;
  const rows = result.data.data.subscribers;
  return (
    <>
      {rows.length ? (
        <table className="w-full text-left text-xs">
          <caption className="sr-only">
            Subscribers, earliest added first
          </caption>
          <thead className="text-muted-foreground">
            <tr>
              <th scope="col" className="pb-2 font-medium">
                Subscriber
              </th>
              <th
                scope="col"
                aria-sort="ascending"
                className="pb-2 pl-4 text-right font-medium"
              >
                Date added
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, pageSize).map((row) => {
              const name =
                row.name ??
                [row.firstName, row.lastName].filter(Boolean).join(" ");
              const contact = row.email ?? row.phone ?? row.externalId;
              return (
                <tr key={row.publicId} className="border-t">
                  <td className="py-3 break-all">
                    {name || (contact ?? row.publicId)}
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
                </tr>
              );
            })}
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
      {(offset > 0 || rows.length > pageSize) && (
        <nav aria-label="Subscriber pages" className="mt-4 flex gap-4 text-xs">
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
