import { useGetBilling } from "@subscriber.dev/api-client/hooks";

export function PlanUsageCard({
  workspaceId,
  user,
}: {
  workspaceId: string;
  user: string;
}) {
  const query = useGetBilling(workspaceId, {
    query: {
      queryKey: ["dashboard", user, workspaceId, "billing"],
      staleTime: 60_000,
      refetchInterval: (query) =>
        query.state.status === "error" ? 30_000 : false,
    },
  });
  const billing = query.data?.status === 200 ? query.data.data : undefined;
  const now = new Date();
  const periodEnd = billing?.currentPeriodEnd
    ? new Date(billing.currentPeriodEnd)
    : billing?.plan === "free"
      ? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))
      : null;
  return (
    <section
      aria-label="Plan and usage"
      className="mx-1 mb-2 space-y-2 rounded-md border bg-background px-3 py-2.5 text-xs"
    >
      {billing ? (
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
            value={Math.min(
              billing.usage.subscribers,
              billing.usage.subscriberLimit,
            )}
            max={billing.usage.subscriberLimit}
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
          {query.isPending ? (
            "Loading plan…"
          ) : (
            <>
              Couldn’t load plan usage.{" "}
              <button
                className="underline"
                disabled={query.isFetching}
                onClick={() => void query.refetch()}
              >
                {query.isFetching ? "Retrying…" : "Retry"}
              </button>
            </>
          )}
        </p>
      )}
    </section>
  );
}
