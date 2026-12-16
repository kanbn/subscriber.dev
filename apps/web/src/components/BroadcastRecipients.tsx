import {
  Dialog,
  DialogBackdrop,
  DialogPanel,
  DialogTitle,
} from "@headlessui/react";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";
import { TbInfoCircle, TbX } from "react-icons/tb";

import type { AudienceCondition } from "@subscriber.dev/api-client/hooks";
import { listBroadcastRecipients } from "@subscriber.dev/api-client/hooks";

import { monoStack } from "./Marketing";
import { TableSkeletonRows } from "./TableSkeletonRows";

interface Props {
  audience: AudienceCondition;
  user: string;
  environment: string;
}
const pageSize = 20;
const button = "rounded-md border px-2.5 py-1.5 disabled:opacity-40";

export function BroadcastRecipients({
  count,
  ...props
}: Props & { count: number }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        className="underline decoration-dotted underline-offset-4 hover:text-foreground hover:decoration-solid"
        onClick={() => setOpen(true)}
      >
        {count.toLocaleString()}{" "}
        {count === 1 ? "subscriber matches" : "subscribers match"}
      </button>
      <Dialog open={open} onClose={setOpen} className="relative z-50">
        <DialogBackdrop
          transition
          className="fixed inset-0 bg-black/40 transition-opacity duration-200 data-closed:opacity-0 motion-reduce:transition-none"
        />
        <DialogPanel
          transition
          style={{ fontFamily: monoStack }}
          className="fixed inset-y-0 right-0 flex h-dvh w-full flex-col gap-4 border-l bg-background p-5 text-xs text-foreground shadow-lg transition-transform duration-[220ms] ease-out data-closed:translate-x-full data-leave:duration-[180ms] data-leave:ease-in motion-reduce:transition-none sm:w-[32rem]"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-1">
              <DialogTitle className="text-sm font-semibold">
                Matching subscribers{" "}
                <span className="font-normal text-muted-foreground">
                  ({count.toLocaleString()})
                </span>
              </DialogTitle>
              <AudienceInfo />
            </div>
            <button
              type="button"
              aria-label="Close"
              className="grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-border/60 hover:text-foreground"
              onClick={() => setOpen(false)}
            >
              <TbX size={12} aria-hidden="true" />
            </button>
          </div>
          <RecipientSearch {...props} />
        </DialogPanel>
      </Dialog>
    </>
  );
}

function AudienceInfo() {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <span
      className="relative shrink-0"
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse") setOpen(false);
      }}
    >
      <button
        type="button"
        aria-label="Who receives this broadcast?"
        aria-describedby={open ? id : undefined}
        className="grid size-5 place-items-center rounded text-muted-foreground hover:text-foreground"
        onPointerEnter={(event) => {
          if (event.pointerType === "mouse") setOpen(true);
        }}
        onFocus={(event) => {
          if (event.currentTarget.matches(":focus-visible")) setOpen(true);
        }}
        onBlur={() => setOpen(false)}
        onClick={() => setOpen(true)}
        onKeyDown={(event) => {
          if (open && event.key === "Escape") {
            event.stopPropagation();
            setOpen(false);
          }
        }}
      >
        <TbInfoCircle size={12} aria-hidden="true" />
      </button>
      {open && (
        <span
          role="tooltip"
          id={id}
          className="pointer-events-none absolute top-full right-0 z-10 w-48 max-w-[65vw] pt-1"
        >
          <span className="block rounded-md bg-foreground px-2.5 py-1.5 text-[11px] leading-4 text-background shadow-md">
            When you send, we skip anyone who’s opted out or has no email
            address.
          </span>
        </span>
      )}
    </span>
  );
}

function RecipientSearch(props: Props) {
  const [input, setInput] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(input.trim()), 200);
    return () => window.clearTimeout(timer);
  }, [input]);
  return (
    <>
      <input
        type="search"
        aria-label="Search matching subscribers"
        placeholder="Search by name or email…"
        maxLength={255}
        value={input}
        onChange={(event) => setInput(event.target.value)}
        className="w-full rounded-md border bg-background px-3 py-2"
      />
      <RecipientResults key={search} {...props} search={search} />
    </>
  );
}

function RecipientResults({
  audience,
  user,
  environment,
  search,
}: Props & { search: string }) {
  const [offset, setOffset] = useState(0);
  const { data, isError, refetch } = useQuery({
    queryKey: [
      "dashboard",
      user,
      environment,
      "broadcast-recipients",
      audience,
      search,
      offset,
    ],
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) =>
      (
        await listBroadcastRecipients(
          { audience, limit: pageSize, offset, q: search || undefined },
          { headers: { "x-environment-id": environment }, signal },
        )
      ).data,
  });
  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto" key={offset}>
        {isError ? (
          <p role="alert">
            Couldn’t load subscribers.{" "}
            <button
              type="button"
              className="underline"
              onClick={() => void refetch()}
            >
              Retry
            </button>
          </p>
        ) : data && !data.recipients.length ? (
          <p role="status" className="py-6 text-center text-muted-foreground">
            {search
              ? "No matching subscribers found."
              : "No subscribers on this page."}
          </p>
        ) : (
          <table
            aria-label="Matching subscribers"
            aria-busy={!data}
            className="w-full table-fixed text-left"
          >
            <thead className="sticky top-0 bg-background text-muted-foreground">
              <tr>
                <th scope="col" className="w-2/5 pb-2 font-medium">
                  Name
                </th>
                <th scope="col" className="pb-2 font-medium">
                  Email
                </th>
              </tr>
            </thead>
            <tbody>
              {!data ? (
                <TableSkeletonRows columns={2} />
              ) : (
                data.recipients.map((row) => {
                  const name =
                    row.name ??
                    [row.firstName, row.lastName].filter(Boolean).join(" ");
                  return (
                    <tr key={row.publicId} className="border-t">
                      <td className="py-3 pr-3 wrap-anywhere">{name || "—"}</td>
                      <td className="py-3 wrap-anywhere text-muted-foreground">
                        {row.email ?? "No email address"}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        )}
      </div>
      <div className="flex items-center gap-2 border-t pt-3">
        <span className="mr-auto text-muted-foreground" aria-live="polite">
          Page {offset / pageSize + 1}
        </span>
        <button
          type="button"
          className={button}
          disabled={!offset}
          onClick={() => setOffset(offset - pageSize)}
        >
          Previous
        </button>
        <button
          type="button"
          className={button}
          disabled={!data?.hasMore}
          onClick={() => setOffset(offset + pageSize)}
        >
          Next
        </button>
      </div>
    </>
  );
}
