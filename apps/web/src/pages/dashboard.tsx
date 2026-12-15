import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/router";
import { useEffect, useState } from "react";
import {
  TbLayoutSidebarLeftCollapse,
  TbLayoutSidebarLeftExpand,
} from "react-icons/tb";

import {
  useGetAnalytics,
  useGetWorkspaces,
  useListEnvironmentBroadcasts,
  useListEnvironments,
} from "@subscriber.dev/api-client/hooks";
import { authClient } from "@subscriber.dev/auth/client";

import shareAnimation from "~/assets/system-regular-1-share.json";
import analyticsAnimation from "~/assets/system-regular-10-analytics.json";
import groupsAnimation from "~/assets/system-regular-96-groups.json";
import listAnimation from "~/assets/system-regular-171-view-list.json";
import envelopeAnimation from "~/assets/system-regular-191-mail-envelope-close.json";
import { AccountMenu } from "~/components/AccountMenu";
import { ActivityLog } from "~/components/ActivityLog";
import { DashboardHeader } from "~/components/DashboardHeader";
import { DashboardLayout } from "~/components/DashboardLayout";
import { ListSearchHeader } from "~/components/ListSearchHeader";
import LottieIcon from "~/components/LottieIcon";
import { monoStack } from "~/components/Marketing";
import { PageHead } from "~/components/PageHead";
import { PlanUsageCard } from "~/components/PlanUsageCard";
import { SubscriberList } from "~/components/SubscriberList";
import { TableSkeletonRows } from "~/components/TableSkeletonRows";
import { WorkflowEditorSkeleton } from "~/components/WorkflowEditorSkeleton";
import { WorkflowList } from "~/components/WorkflowList";
import { WorkspaceMenu } from "~/components/WorkspaceMenu";

// Play the asset’s entrance segment so the three bars build up on each hover.
const chartEntrance = { ...analyticsAnimation, ip: 0, op: 60 };

export default function Dashboard() {
  const router = useRouter();
  const { data: session, isPending } = authClient.useSession();
  useEffect(() => {
    if (router.isReady && !isPending && !session)
      void router.replace({
        pathname: "/auth",
        query: { next: router.asPath },
      });
  }, [isPending, session, router]);
  return (
    <div style={{ fontFamily: monoStack }}>
      <PageHead title="Dashboard · subscriber.dev" />
      <Workspace
        key={session?.user.id ?? "loading"}
        user={session?.user.id ?? ""}
        email={session?.user.email ?? ""}
      />
    </div>
  );
}

const WorkflowEditor = dynamic(
  () => import("~/components/editor/WorkflowEditor"),
  { loading: () => <WorkflowEditorSkeleton /> },
);

const shareHover = { ...shareAnimation, ip: 70, op: 145 };
const listHover = { ...listAnimation, ip: 70, op: 130 };

const menu = [
  { name: "Dashboard", icon: "analytics", animation: chartEntrance },
  { name: "Workflows", icon: "share", animation: shareHover },
  { name: "Subscribers", icon: "groups", animation: groupsAnimation },
  {
    name: "Broadcasts",
    icon: "mail-envelope-close",
    animation: envelopeAnimation,
  },
  { name: "Activity", icon: "view-list", animation: listHover },
] as const;

function Workspace({ user, email }: { user: string; email: string }) {
  const router = useRouter();
  const [editorDirty, setEditorDirty] = useState(false);
  const canLeave = () =>
    !editorDirty || window.confirm("Discard unsaved email changes?");
  const guardLink = (event: { preventDefault: () => void }) => {
    if (!canLeave()) event.preventDefault();
  };
  const scoped = router.pathname !== "/dashboard";
  const editing =
    router.pathname.endsWith("/[workflowId]") ||
    typeof router.query.workflowId === "string";
  const slug = editing
    ? "workflows"
    : scoped
      ? router.pathname.split("/").pop()
      : router.query.view;
  const section =
    menu.find(
      (item) =>
        item.name.toLowerCase() === (slug === "logs" ? "activity" : slug),
    )?.name ?? "Dashboard";
  const [animation, replay] = useState({ icon: "", index: 0 });
  const [collapsed, collapse] = useState(
    () =>
      typeof window !== "undefined" &&
      localStorage.getItem("subscriber.sidebar-collapsed") === "true",
  );
  const toggleCollapse = () => {
    collapse(!collapsed);
    localStorage.setItem("subscriber.sidebar-collapsed", String(!collapsed));
  };
  const result = useGetWorkspaces({
    query: {
      enabled: Boolean(user),
      queryKey: ["dashboard", user, "workspaces"],
    },
  });
  const items = result.data?.status === 200 ? result.data.data : [];
  const workspace = router.query.workspacePublicId
    ? items.find((item) => item.publicId === router.query.workspacePublicId)
    : items[0];
  const workspaceId = workspace?.publicId ?? "";
  const environments = useListEnvironments(workspaceId, {
    query: {
      enabled: router.isReady && Boolean(workspaceId),
      queryKey: ["dashboard", user, workspaceId, "environments"],
    },
  });
  const choices =
    environments.data?.status === 200
      ? environments.data.data.environments
      : [];
  const environment = router.query.environmentPublicId
    ? choices.find((item) => item.publicId === router.query.environmentPublicId)
    : choices[0];
  const contextPending =
    result.isPending || (Boolean(workspace) && environments.isPending);
  const envId = environment?.publicId ?? "";
  const viewKey =
    typeof router.query.environmentPublicId === "string"
      ? router.query.environmentPublicId
      : envId;
  function destination(
    name: (typeof menu)[number]["name"],
    envId = environment?.publicId,
    wsId = workspaceId,
  ) {
    if (wsId && envId)
      return `/workspaces/${encodeURIComponent(wsId)}/environments/${encodeURIComponent(envId)}/${name.toLowerCase()}`;
    const query = new URLSearchParams();
    if (wsId) query.set("workspacePublicId", wsId);
    if (envId) query.set("environmentPublicId", envId);
    if (name !== "Dashboard") query.set("view", name.toLowerCase());
    return query.size ? `/dashboard?${query}` : "/dashboard";
  }
  const requests =
    section === "Activity" &&
    (slug === "logs" || router.query.tab === "requests");
  const sectionUrl =
    destination(section) + (requests && environment ? "?tab=requests" : "");
  useEffect(() => {
    if (router.isReady && (!scoped || slug === "logs") && environment)
      void router.replace(sectionUrl);
  }, [router, scoped, slug, environment, sectionUrl]);
  return (
    <DashboardLayout
      navigation={(closeSideNav) => (
        <nav
          aria-label="Workspace navigation"
          className={`flex h-full flex-col justify-between border-r border-light-300 bg-light-100 p-3 text-xs md:border-r-0 md:py-0 md:pl-0 dark:border-dark-300 dark:bg-dark-100 [&_label]:text-xs ${collapsed ? "w-64 md:w-12" : "w-64"}`}
        >
          <div>
            <div className="hidden h-[45px] items-center justify-between pb-3 md:flex">
              {!collapsed && (
                <Link
                  onNavigate={guardLink}
                  href="/"
                  className="pl-2 text-sm font-bold tracking-tight"
                >
                  subscriber.dev
                </Link>
              )}
              <button
                aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                aria-expanded={!collapsed}
                className={`grid h-8 place-items-center rounded-md hover:bg-light-200 dark:hover:bg-dark-200 ${collapsed ? "w-full" : "w-8"}`}
                onClick={toggleCollapse}
              >
                {collapsed ? (
                  <TbLayoutSidebarLeftExpand
                    size={18}
                    className="text-light-900 dark:text-dark-900"
                  />
                ) : (
                  <TbLayoutSidebarLeftCollapse
                    size={18}
                    className="text-light-900 dark:text-dark-900"
                  />
                )}
              </button>
            </div>
            <div className="mx-1 mb-4 hidden w-auto border-b border-light-300 md:block dark:border-dark-400" />
            {(workspace ?? result.isPending) && (
              <WorkspaceMenu
                workspace={workspace}
                availableWorkspaces={items}
                isLoading={result.isPending}
                isCollapsed={collapsed}
                switchWorkspace={(item) => {
                  if (item.publicId !== workspaceId && canLeave())
                    void router.push(destination(section, "", item.publicId));
                  closeSideNav();
                }}
              />
            )}
            <ul className="space-y-1">
              {menu.map((item) => (
                <li key={item.name}>
                  <Link
                    onNavigate={guardLink}
                    href={destination(item.name)}
                    scroll={false}
                    aria-label={item.name}
                    aria-current={section === item.name ? "page" : undefined}
                    title={collapsed ? item.name : undefined}
                    onMouseEnter={() => {
                      if (
                        !window.matchMedia("(prefers-reduced-motion: reduce)")
                          .matches
                      )
                        replay((previous) => ({
                          icon: item.icon,
                          index: previous.index + 1,
                        }));
                    }}
                    className={`group flex h-[34px] w-full items-center gap-2 rounded-md p-1.5 font-medium hover:bg-light-200 dark:hover:bg-dark-200 ${section === item.name ? "bg-border/60" : ""} ${collapsed ? "md:justify-center" : ""}`}
                    onClick={closeSideNav}
                  >
                    <span
                      aria-hidden="true"
                      className="relative grid size-5 shrink-0 place-items-center motion-safe:[&:has(svg)>span:first-child]:invisible"
                    >
                      <span
                        className="absolute inset-0 bg-current mask-contain mask-center mask-no-repeat"
                        style={{
                          maskImage: `url(/icons/system-regular-${item.icon}.svg)`,
                        }}
                      />
                      {animation.icon === item.icon && (
                        <span className="absolute inset-0 grid place-items-center motion-reduce:hidden [&_g[fill]:not([fill=none])]:fill-current [&_g[stroke]:not([stroke=none])]:stroke-current [&_path[fill]:not([fill=none])]:fill-current [&_path[stroke]:not([stroke=none])]:stroke-current">
                          <LottieIcon
                            index={animation.index}
                            json={item.animation}
                            isPlaying
                          />
                        </span>
                      )}
                    </span>

                    <span className={collapsed ? "md:hidden" : ""}>
                      {item.name}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
          <div className="flex flex-col">
            {(workspaceId || result.isPending) && (
              <div className={collapsed ? "md:hidden" : undefined}>
                <PlanUsageCard workspaceId={workspaceId} user={user} />
              </div>
            )}
            {!user ? (
              <div
                aria-label="Loading account"
                className="p-1.5"
              >
                <div className="h-6 w-3/4 rounded bg-border motion-safe:animate-pulse" />
              </div>
            ) : (
              <AccountMenu
                email={email}
                collapsed={collapsed}
                onSignOut={() => {
                  if (canLeave()) void authClient.signOut();
                }}
              />
            )}
          </div>
        </nav>
      )}
    >
      <div
        className={
          editing
            ? "@container h-full min-w-0 px-5 py-8 md:px-6 lg:px-8"
            : "m-auto h-full max-w-[1100px] p-8 px-5 md:px-28 md:py-12"
        }
      >
        {workspace || contextPending ? (
          <>
            {((!environment && !contextPending) ||
              section === "Dashboard" ||
              section === "Activity" ||
              (section === "Workflows" && !editing)) && (
              <DashboardHeader title={section} />
            )}
            {environment || contextPending ? (
              editing ? (
                environment ? (
                  <WorkflowEditor key={envId} onDirtyChange={setEditorDirty} />
                ) : (
                  <WorkflowEditorSkeleton />
                )
              ) : section === "Subscribers" ? (
                <SubscriberList
                  key={viewKey}
                  workspace={workspaceId}
                  environment={envId}
                  user={user}
                />
              ) : section === "Activity" ? (
                <ActivityLog
                  key={viewKey}
                  href={destination("Activity")}
                  requests={requests}
                  environment={envId}
                  user={user}
                />
              ) : section === "Workflows" ? (
                <WorkflowList
                  key={viewKey}
                  workspace={workspaceId}
                  environment={envId}
                  user={user}
                />
              ) : (
                <Overview
                  key={viewKey}
                  environment={envId}
                  section={section}
                  user={user}
                />
              )
            ) : (
              <p>
                {environments.isError
                  ? "Couldn’t load environments."
                  : environments.isPending
                    ? "Loading environments…"
                    : router.query.environmentPublicId
                      ? "Environment unavailable."
                      : "This workspace has no environments yet."}
              </p>
            )}
          </>
        ) : (
          <>
            <h1 className="mb-6 font-bold tracking-tight">{section}</h1>
            {
              <p>
                {result.isError
                  ? "Couldn’t load your workspaces."
                  : result.isPending
                    ? "Loading workspaces…"
                    : router.query.workspacePublicId
                      ? "Workspace unavailable."
                      : "Create a workspace from the CLI to get started."}
              </p>
            }
          </>
        )}
      </div>
    </DashboardLayout>
  );
}

function Overview({
  environment,
  section,
  user,
}: {
  environment: string;
  section: string;
  user: string;
}) {
  const request = { headers: { "x-environment-id": environment } };
  const scope = ["dashboard", user, environment];
  const analytics = useGetAnalytics(
    { days: 30 },
    {
      request,
      query: {
        enabled: Boolean(environment) && section === "Dashboard",
        queryKey: [...scope, "analytics", 30],
      },
    },
  );
  const counts =
    analytics.data?.status === 200
      ? analytics.data.data.subscribers
      : undefined;
  if (section === "Dashboard") {
    if (!counts && analytics.isError)
      return <p>Couldn’t load subscriber counts.</p>;
    return <SubscriberCountCards counts={counts} />;
  }
  return <BroadcastList environment={environment} user={user} />;
}

function SubscriberCountCards({
  counts,
}: {
  counts?: { total: number; newInPeriod: number; optedOut: number };
}) {
  return (
    <section aria-label="Subscriber counts" aria-busy={!counts}>
      <dl className="3xl:grid-cols-4 grid h-fit w-full grid-cols-1 gap-3 sm:grid-cols-1 md:grid-cols-2 lg:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-3">
        {Object.entries({
          "Total subscribers": counts?.total,
          "New in 30 days": counts?.newInPeriod,
          "Opted out": counts?.optedOut,
        }).map(([label, value]) => (
          <div
            key={label}
            className="group relative flex h-[92px] w-full flex-col justify-between rounded-lg p-4 ring-1 ring-light-400 transition-colors ring-inset hover:bg-light-200 dark:ring-dark-300 dark:hover:bg-dark-100"
          >
            <dt className="text-sm text-muted-foreground">{label}</dt>
            <dd className="mt-1 text-2xl font-semibold tabular-nums">
              {value === undefined ? (
                <span
                  aria-hidden="true"
                  className="inline-block h-5 w-14 rounded-xs bg-border align-middle motion-safe:animate-pulse"
                />
              ) : (
                value.toLocaleString()
              )}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function BroadcastList({
  environment,
  user,
}: {
  environment: string;
  user: string;
}) {
  const [search, setSearch] = useState("");
  return (
    <>
      <ListSearchHeader title="Broadcasts" setSearch={setSearch} />
      <BroadcastResults
        key={search}
        environment={environment}
        user={user}
        search={search}
      />
    </>
  );
}

function BroadcastResults({
  environment,
  user,
  search,
}: {
  environment: string;
  user: string;
  search: string;
}) {
  const [offset, setOffset] = useState(0);
  const pageSize = 25;
  const result = useListEnvironmentBroadcasts(
    { limit: pageSize + 1, offset, q: search || undefined },
    {
      request: { headers: { "x-environment-id": environment } },
      query: {
        enabled: Boolean(environment),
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
      {!rows || rows.length ? (
        <table aria-busy={!rows} className="w-full text-left text-xs">
          <caption className="sr-only">Recent broadcasts, newest first</caption>
          <thead className="text-muted-foreground">
            <tr>
              <th scope="col" className="pb-2 font-medium">
                Broadcast
              </th>
              <th
                scope="col"
                aria-sort="descending"
                className="pb-2 pl-4 text-right font-medium"
              >
                Date created
              </th>
            </tr>
          </thead>
          <tbody>
            {!rows ? (
              <TableSkeletonRows columns={2} twoLines />
            ) : (
              rows.slice(0, pageSize).map((row) => (
                <tr key={row.publicId} className="border-t">
                  <td className="py-3 break-words">
                    {row.workflowName}
                    <div className="text-muted-foreground">
                      <span className="capitalize">{row.status}</span> ·{" "}
                      {row.matchedCount === null
                        ? "Audience pending"
                        : `${row.matchedCount.toLocaleString()} matched`}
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
                </tr>
              ))
            )}
          </tbody>
        </table>
      ) : (
        <p>
          {offset
            ? "No more broadcasts."
            : search
              ? "No broadcasts match your search."
              : "No broadcasts yet."}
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
