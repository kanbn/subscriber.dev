import { useId, useState } from "react";

import { useGetBilling } from "@subscriber.dev/api-client/hooks";

export function PlanUsageCard({
  collapsed,
  workspaceId,
  user,
}: {
  collapsed: boolean;
  workspaceId: string;
  user: string;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const query = useGetBilling(workspaceId, {
    query: {
      queryKey: ["dashboard", user, workspaceId, "billing"],
      enabled: Boolean(workspaceId && user),
      staleTime: 60_000,
      refetchInterval: (query) =>
        query.state.status === "error" ? 30_000 : false,
    },
  });
  const billing = query.data?.status === 200 ? query.data.data : undefined;
  const loading = query.isPending;
  const now = new Date();
  const periodEnd = billing?.currentPeriodEnd
    ? new Date(billing.currentPeriodEnd)
    : billing?.plan === "free"
      ? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))
      : null;
  const limit = billing?.usage.subscriberLimit ?? 0;
  const used = billing?.usage.subscribers ?? 0;
  const percent = limit > 0 ? Math.min(100, (100 * used) / limit) : 0;
  const allowance =
    limit >= 1000 && limit % 1000 === 0
      ? `${limit / 1000}K`
      : limit.toLocaleString();
  return (
    <div
      className="relative"
      onPointerLeave={(event) => {
        if (
          event.pointerType === "mouse" &&
          !event.currentTarget.matches(":focus-within")
        )
          setOpen(false);
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") setOpen(false);
      }}
    >
      {collapsed && (
        <button
          type="button"
          aria-label={
            billing
              ? `${billing.plan} plan, ${used.toLocaleString()} of ${limit.toLocaleString()} subscribers`
              : "Plan and usage"
          }
          aria-expanded={open}
          aria-controls={id}
          onPointerEnter={(event) => {
            if (event.pointerType === "mouse") setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          className="mb-2 hidden size-9 place-items-center rounded-md hover:bg-border/50 md:grid"
        >
          {loading ? (
            <span className="size-8 rounded-full border-2 border-border motion-safe:animate-pulse" />
          ) : (
            <span
              className={`relative grid size-8 place-items-center font-semibold tabular-nums ${allowance.length >= 4 ? "text-[8px]" : "text-[10px]"}`}
              aria-hidden="true"
            >
              <svg
                viewBox="0 0 32 32"
                className="absolute inset-0 size-full -rotate-90 fill-none stroke-[2.5]"
              >
                <circle cx="16" cy="16" r="14" className="stroke-border" />
                <circle
                  cx="16"
                  cy="16"
                  r="14"
                  pathLength="100"
                  strokeDasharray={`${percent} 100`}
                  className={
                    used > limit ? "stroke-red-500" : "stroke-foreground"
                  }
                />
              </svg>
              {billing ? allowance : "!"}
            </span>
          )}
        </button>
      )}
      <div
        id={id}
        className={
          collapsed
            ? `md:absolute md:bottom-0 md:left-full md:z-50 md:w-64 md:pl-2 ${open ? "" : "md:hidden"}`
            : undefined
        }
      >
        <section
          aria-busy={loading}
          aria-label="Plan and usage"
          className={`mx-1 mb-2 min-h-[6.125rem] space-y-2 rounded-md border bg-background px-3 py-2.5 text-xs leading-4 ${collapsed ? "md:m-0 md:shadow-lg" : ""}`}
        >
          {loading ? (
            <div
              aria-hidden="true"
              className="space-y-2 motion-safe:animate-pulse"
            >
              <div className="h-4 w-20 rounded-xs bg-border" />
              <div className="h-4 w-3/4 rounded-xs bg-border" />
              <div className="h-1 w-full rounded-full bg-border" />
              <div className="h-4 w-28 rounded-xs bg-border" />
            </div>
          ) : billing ? (
            <>
              <p className="font-semibold">
                <span className="capitalize">{billing.plan}</span> plan
              </p>
              <p>
                {billing.usage.subscribers.toLocaleString()} /{" "}
                {billing.usage.subscriberLimit.toLocaleString()} subscribers
              </p>
              <progress
                aria-label="Subscriber usage"
                value={Math.min(used, limit)}
                max={limit}
                className="block h-1 w-full appearance-none overflow-hidden rounded-full bg-border [&::-moz-progress-bar]:bg-foreground [&::-webkit-progress-bar]:bg-border [&::-webkit-progress-value]:bg-foreground"
              />
              {periodEnd && (
                <p className="text-muted-foreground">
                  Period ends{" "}
                  <time dateTime={periodEnd.toISOString()}>
                    {periodEnd.toLocaleDateString(undefined, {
                      month: "short",
                      day: "numeric",
                      timeZone: "UTC",
                    })}
                  </time>
                </p>
              )}
            </>
          ) : (
            <p className="text-muted-foreground">
              Couldn’t load plan usage.{" "}
              <button
                className="underline"
                disabled={query.isFetching}
                onClick={() => void query.refetch()}
              >
                {query.isFetching ? "Retrying…" : "Retry"}
              </button>
            </p>
          )}
        </section>
      </div>
    </div>
  );
}
