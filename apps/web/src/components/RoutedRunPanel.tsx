import { useRouter } from "next/router";

import type { ListEnvironmentRunsResponseDtoRunsItem as ActivityRun } from "@subscriber.dev/api-client/hooks";
import { useListEnvironmentRuns } from "@subscriber.dev/api-client/hooks";

import { RunPanel, RunTime, StepTimeline } from "./RunPanel";
import { StatusPill } from "./StatusPill";
import { EmailDetail } from "./SubscriberActivity";

export function subscriberLabel(subscriber: ActivityRun["subscriber"]) {
  return (
    [subscriber.email, subscriber.name, subscriber.externalId].find(Boolean) ??
    subscriber.publicId
  );
}

export function RoutedRunPanel({
  environment,
  user,
  workflowId,
  runId,
  listed,
  pending,
  onClose,
}: {
  environment: string;
  user: string;
  workflowId?: string;
  runId?: string;
  listed?: ActivityRun;
  pending: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const legacyPath = router.query.workflowId;
  const emailId =
    router.pathname.endsWith("/emails/[emailPublicId]") &&
    typeof router.query.emailPublicId === "string"
      ? router.query.emailPublicId
      : Array.isArray(legacyPath) && legacyPath[3] === "emails"
        ? legacyPath[4]
        : undefined;
  function setEmailId(id?: string) {
    const url = new URL(router.asPath, window.location.origin);
    const runPath = url.pathname.replace(/\/emails\/[^/]+\/?$/, "");
    const path = id ? runPath + "/emails/" + encodeURIComponent(id) : runPath;
    void router.replace(path + url.search, undefined, { scroll: false });
  }
  // Shared links and runs pushed off the page by polling need an exact lookup.
  const detail = useListEnvironmentRuns(
    { limit: 1, publicId: runId },
    {
      request: { headers: { "x-environment-id": environment } },
      query: {
        enabled: Boolean(environment && runId && !listed && !pending),
        queryKey: ["dashboard", user, environment, "activity-run", runId],
        refetchInterval: (query) =>
          query.state.data?.status === 200 &&
          query.state.data.data.runs[0]?.status === "active"
            ? 5_000
            : false,
      },
    },
  );
  const selected =
    listed ??
    (detail.data?.status === 200
      ? detail.data.data.runs.find(
          (run) =>
            run.publicId === runId &&
            (!workflowId || run.workflow?.publicId === workflowId),
        )
      : undefined);
  return (
    <RunPanel
      open={Boolean(runId)}
      onClose={onClose}
      title={
        emailId
          ? "Sent email"
          : selected?.broadcast
            ? "Broadcast run"
            : "Workflow run"
      }
    >
      {!selected &&
        runId &&
        (detail.isError ? (
          <p>
            Couldn’t load run.{" "}
            <button className="underline" onClick={() => void detail.refetch()}>
              Retry
            </button>
          </p>
        ) : (
          <p role="status" className="text-muted-foreground">
            {detail.isPending ? "Loading run…" : "Run not found."}
          </p>
        ))}
      {selected &&
      emailId &&
      !selected.steps.some((step) => step.emailPublicId === emailId) ? (
        <p role="status">Email not found.</p>
      ) : (
        selected &&
        (emailId ? (
          <EmailDetail
            key={emailId}
            emailId={emailId}
            environment={environment}
            user={user}
            subscriberId={selected.subscriber.publicId}
            currentEmail={selected.subscriber.email}
            onBack={workflowId ? undefined : () => setEmailId(undefined)}
            backLabel="Back to run"
          />
        ) : (
          <div className="space-y-5">
            <div className="space-y-1 border-b pb-4">
              <div className="flex items-center justify-between gap-3">
                <h3 className="font-medium wrap-anywhere">
                  {selected.broadcast?.name ?? selected.workflow?.name}
                </h3>
                <StatusPill status={selected.status} />
              </div>
              <p className="wrap-anywhere">
                {subscriberLabel(selected.subscriber)}
              </p>
              <p className="text-muted-foreground">
                Triggered <RunTime at={selected.triggeredAt} />
              </p>
            </div>
            <StepTimeline steps={selected.steps} onOpen={setEmailId} />
          </div>
        ))
      )}
    </RunPanel>
  );
}
