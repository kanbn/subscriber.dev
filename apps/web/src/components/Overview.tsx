import Link from "next/link";
import { useState } from "react";
import { TbCheck, TbCircle, TbInfoCircle } from "react-icons/tb";

import type { GetDashboardAnalyticsChannel } from "@subscriber.dev/api-client/hooks";
import {
  useGetDashboardAnalytics,
  useListEnvironmentRuns,
  useListIntegrations,
  useListWorkflows,
} from "@subscriber.dev/api-client/hooks";

import { useIsomorphicLayoutEffect } from "~/hooks/useIsomorphicLayoutEffect";
import { RunTable } from "./ActivityLog";
import { DashboardHeader } from "./DashboardHeader";
import { DashboardSelect } from "./DashboardSelect";
import { DOCS_URL } from "./Marketing";
import { SendActivity, Sparkline } from "./SendActivity";

interface Props {
  environment: string;
  user: string;
  subscribersHref: string;
  activityHref: string;
  broadcastsHref: string;
  workflowsHref: string;
  integrationsHref: string;
}
const channels = [
  ["email", "Email"],
  ["webhook", "Webhook"],
] as const;
const periods = [
  ["7", "Last 7 days"],
  ["30", "Last 30 days"],
  ["90", "Last 90 days"],
] as const;

export function Overview(props: Props) {
  const { environment, user, activityHref, subscribersHref, broadcastsHref } =
    props;
  const [channel, setChannel] = useState<GetDashboardAnalyticsChannel>("email");
  const [days, setDays] = useState("30");
  const scope = ["dashboard", user, environment];
  const request = { headers: { "x-environment-id": environment } };
  const enabled = Boolean(environment);
  const summary = useGetDashboardAnalytics(
    { days: Number(days), channel },
    {
      request,
      query: {
        enabled,
        queryKey: [...scope, "overview", channel, days],
        refetchInterval: 60000,
      },
    },
  );
  const recent = useListEnvironmentRuns(
    { limit: 5, offset: 0 },
    {
      request,
      query: {
        enabled,
        queryKey: [...scope, "recent-runs"],
        refetchInterval: 15000,
      },
    },
  );
  const runs = recent.data?.status === 200 ? recent.data.data.runs : undefined;
  const data = summary.data?.status === 200 ? summary.data.data : undefined;
  const setup = runs?.length === 0 && data?.subscribers.total === 0;
  const trackingStart = data?.unsubscribeTrackingStartedAt;
  const firstDay = data?.activity[0]?.day;
  const since =
    trackingStart &&
    firstDay &&
    Date.parse(trackingStart) > Date.parse(firstDay)
      ? new Date(trackingStart).toLocaleDateString("en-GB", {
          day: "numeric",
          month: "short",
          year: "numeric",
          timeZone: "UTC",
        })
      : null;
  const sent = data?.activity.reduce((sum, row) => sum + row.sent, 0);
  const unsubscribed = data?.activity.some((row) => row.unsubscribed !== null)
    ? data.activity.reduce((sum, row) => sum + (row.unsubscribed ?? 0), 0)
    : undefined;
  const failed = data?.activity.reduce((sum, row) => sum + row.failed, 0);
  const change =
    data?.previousSent && sent !== undefined
      ? Math.round((sent / data.previousSent - 1) * 100)
      : null;
  const cards = [
    {
      label: "Subscribers",
      metric: "subscriberTotal" as const,
      value: data?.subscribers.total,
      detail: `+${data?.subscribers.newInPeriod.toLocaleString()} in ${days} days`,
      href: subscribersHref,
    },
    {
      label: channel === "email" ? "Emails sent" : "Webhooks sent",
      metric: "sent" as const,
      value: sent,
      detail:
        change === null
          ? `Last ${days} days`
          : `${change > 0 ? "+" : ""}${change}% vs previous ${days} days`,
      href: activityHref,
    },
    channel === "email"
      ? {
          label: "Unsubscribed",
          metric: "unsubscribed" as const,
          value: unsubscribed,
          detail: since ? `Since ${since}` : `Last ${days} days`,
          hint: since
            ? `Email link and one-click unsubscribe tracking began on ${since} (UTC). Earlier data is unavailable.`
            : undefined,
          href: subscribersHref,
        }
      : {
          label: "Failed webhooks",
          metric: "failed" as const,
          value: failed,
          detail: `Last ${days} days`,
          href: activityHref,
        },
  ];
  return (
    <>
      <DashboardHeader title="Overview" compact>
        {!setup && (
          <div className="flex flex-wrap items-center gap-3">
            <DashboardSelect
              compact
              label="Send channel"
              value={channel}
              options={channels}
              onChange={setChannel}
            />
            <DashboardSelect
              compact
              label="Reporting period"
              value={days}
              options={periods}
              onChange={setDays}
            />
          </div>
        )}
      </DashboardHeader>
      {summary.isError ? (
        <p>
          Couldn’t load analytics.{" "}
          <button className="underline" onClick={() => void summary.refetch()}>
            Retry
          </button>
        </p>
      ) : setup ? (
        <Setup {...props} subscribers={0} />
      ) : (
        <div className="space-y-8">
          <section
            className="grid gap-3 sm:grid-cols-3"
            aria-label="Overview"
            aria-busy={!data}
          >
            {cards.map(({ label, value, detail, href, metric, hint }) => (
              <Link
                href={href}
                key={label}
                className="group relative rounded-lg border p-4 transition-colors hover:bg-foreground/5"
              >
                <div className="text-xs font-medium text-foreground/80">
                  {label}
                  {hint && (
                    <>
                      <TbInfoCircle aria-hidden className="ml-1 inline" />
                      <span
                        role="tooltip"
                        className="pointer-events-none absolute top-full right-0 z-20 w-60 max-w-full rounded-md border bg-background p-3 font-normal opacity-0 shadow-sm group-hover:opacity-100 group-focus-visible:opacity-100"
                      >
                        {hint}
                      </span>
                    </>
                  )}
                </div>
                <div className="my-1.5 flex min-h-8 items-center justify-between gap-2">
                  <span className="text-xl font-semibold tabular-nums">
                    {value?.toLocaleString() ?? "—"}
                  </span>
                  {data && (
                    <Sparkline activity={data.activity} metric={metric} />
                  )}
                </div>
                <div className="text-xs text-muted-foreground">
                  {data ? detail : " "}
                </div>
              </Link>
            ))}
          </section>
          <SendActivity
            key={channel}
            channel={channel}
            activity={data?.activity}
          />
          {runs?.length === 0 && data && channel === "email" && (
            <SetupReminder {...props} subscribers={data.subscribers.total} />
          )}
        </div>
      )}
      {(recent.isError || runs?.length !== 0) && (
        <section className="mt-8">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-medium tracking-tight">
              Recent runs{" "}
              <span className="ml-1 text-xs font-normal tracking-normal text-muted-foreground">
                All channels
              </span>
            </h2>
            <Link
              href={activityHref}
              className="text-xs text-muted-foreground hover:underline"
            >
              View all →
            </Link>
          </div>
          {recent.isError ? (
            <p>
              Couldn’t load runs.{" "}
              <button
                className="underline"
                onClick={() => void recent.refetch()}
              >
                Retry
              </button>
            </p>
          ) : (
            <RunTable
              expandable
              href={activityHref}
              workflowsHref={props.workflowsHref}
              subscribersHref={subscribersHref}
              runs={runs}
              broadcastsHref={broadcastsHref}
            />
          )}
        </section>
      )}
    </>
  );
}

function SetupReminder(props: Props & { subscribers: number }) {
  const key = `overview:setup:${props.user}:${props.environment}`;
  const [dismissed, setDismissed] = useState(false);
  useIsomorphicLayoutEffect(() => {
    try {
      setDismissed(localStorage.getItem(key) === "true");
    } catch {
      setDismissed(false);
    }
  }, [key]);
  function dismiss() {
    setDismissed(true);
    try {
      localStorage.setItem(key, "true");
    } catch {
      // Storage may be disabled. Keep the checklist hidden for this visit.
    }
  }
  return dismissed ? null : <Setup {...props} onDismiss={dismiss} />;
}

function Setup({
  onDismiss,
  integrationsHref,
  user,
  environment,
  subscribers,
  subscribersHref,
  workflowsHref,
}: Props & { subscribers: number; onDismiss?: () => void }) {
  const scope = ["dashboard", user, environment];
  const request = { headers: { "x-environment-id": environment } };
  const integrations = useListIntegrations({
    request,
    query: { queryKey: [...scope, "integrations"], refetchInterval: 15000 },
  });
  const workflows = useListWorkflows(
    { limit: 1, offset: 0 },
    {
      request,
      query: {
        queryKey: [...scope, "setup-workflows"],
        refetchInterval: 15000,
      },
    },
  );
  const provider =
    integrations.data?.status === 200 &&
    integrations.data.data.integrations.some(
      (i) => typeof i.fromEmail === "string",
    );
  const workflow =
    workflows.data?.status === 200 && workflows.data.data.workflows.length > 0;
  const steps = [
    {
      label: "Connect your email provider",
      done: provider,
      href: integrationsHref,
    },
    {
      label: "Add your first subscriber",
      done: subscribers > 0,
      href: subscribersHref,
    },
    { label: "Create a workflow", done: workflow, href: workflowsHref },
    {
      label: "Trigger your first run",
      done: false,
      href: DOCS_URL + "/quickstart",
    },
  ];
  const count = steps.filter((step) => step.done).length;
  return (
    <section className="rounded-lg border p-5 sm:p-7">
      <div className="flex items-center justify-between gap-4">
        <h2 className="font-medium">Send your first email</h2>
        <span className="ml-auto shrink-0 text-xs text-muted-foreground">
          {count} of 4
        </span>
        {onDismiss && (
          <button
            className="text-xs text-muted-foreground hover:underline"
            onClick={onDismiss}
          >
            Dismiss
          </button>
        )}
      </div>
      <div className="mt-4 mb-5 flex gap-1">
        {steps.map((step, i) => (
          <div
            key={step.label}
            className={`h-1 grow rounded-full ${i < count ? "bg-foreground" : "bg-border"}`}
          />
        ))}
      </div>
      {steps.map(({ label, done, href }) => (
        <Link
          key={label}
          href={href}
          className="flex items-center gap-3 border-b py-4 text-sm hover:underline"
        >
          {done ? (
            <TbCheck
              aria-label="Complete"
              className="shrink-0 text-emerald-600"
            />
          ) : (
            <TbCircle
              aria-label="Incomplete"
              className="shrink-0 text-muted-foreground"
            />
          )}
          {label}
          <span className="ml-auto">
            {href.startsWith("https") ? "↗" : "→"}
          </span>
        </Link>
      ))}
      {(integrations.isError || workflows.isError) && (
        <p className="mt-4 text-xs">Some setup steps couldn’t be verified.</p>
      )}
      <p className="mt-6 text-xs leading-6 text-muted-foreground">
        Prefer the terminal? Run{" "}
        <code className="rounded bg-border px-1.5 py-1 text-foreground">
          subscriber
        </code>{" "}
        or follow the{" "}
        <a className="underline" href={DOCS_URL + "/quickstart"}>
          quickstart
        </a>
        .
      </p>
    </section>
  );
}
