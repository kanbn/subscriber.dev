import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/router";
import { useEffect, useState } from "react";
import {
  TbLayoutSidebarLeftCollapse,
  TbLayoutSidebarLeftExpand,
} from "react-icons/tb";

import {
  useGetCurrentUser,
  useGetWorkspaces,
  useListEnvironments,
} from "@subscriber.dev/api-client/hooks";
import { authClient } from "@subscriber.dev/auth/client";

import shareAnimation from "~/assets/system-regular-1-share.json";
import analyticsAnimation from "~/assets/system-regular-10-analytics.json";
import settingsAnimation from "~/assets/system-regular-63-settings-cog.json";
import groupsAnimation from "~/assets/system-regular-96-groups.json";
import listAnimation from "~/assets/system-regular-171-view-list.json";
import envelopeAnimation from "~/assets/system-regular-191-mail-envelope-close.json";
import { AccountMenu } from "~/components/AccountMenu";
import { ActivityLog } from "~/components/ActivityLog";
import {
  BroadcastEditor,
  BroadcastSkeleton,
} from "~/components/BroadcastEditor";
import { BroadcastList } from "~/components/BroadcastList";
import { CreateWorkspace } from "~/components/CreateWorkspace";
import { DashboardHeader } from "~/components/DashboardHeader";
import { DashboardLayout } from "~/components/DashboardLayout";
import {
  accountSearchParams,
  selectEnvironment,
  switcherLabels,
} from "~/components/environmentSelection";
import LottieIcon from "~/components/LottieIcon";
import { monoStack } from "~/components/Marketing";
import { Overview } from "~/components/Overview";
import { PageHead } from "~/components/PageHead";
import { PlanUsageCard } from "~/components/PlanUsageCard";
import { settingsLabels, settingsTabFor } from "~/components/settingsTabs";
import { SubscriberList } from "~/components/SubscriberList";
import { WorkflowEditorSkeleton } from "~/components/WorkflowEditorSkeleton";
import { WorkflowList } from "~/components/WorkflowList";
import { WorkspaceMenu } from "~/components/WorkspaceMenu";
import { useIsomorphicLayoutEffect } from "~/hooks/useIsomorphicLayoutEffect";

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
      <PageHead
        title={
          router.pathname.startsWith("/account/")
            ? "Account settings · subscriber.dev"
            : router.pathname.includes("/settings/")
              ? `${settingsLabels[settingsTabFor(router.pathname)]} · Settings · subscriber.dev`
              : "Overview · subscriber.dev"
        }
      />
      <Workspace
        key={session?.user.id ?? "loading"}
        user={session?.user.id ?? ""}
        email={session?.user.email ?? ""}
        image={session?.user.image}
      />
    </div>
  );
}

const AccountSettings = dynamic(() => import("~/components/AccountSettings"));
const Settings = dynamic(() => import("~/components/Settings"));

const WorkflowEditor = dynamic(
  () => import("~/components/editor/WorkflowEditor"),
  { loading: () => <WorkflowEditorSkeleton /> },
);

const shareHover = { ...shareAnimation, ip: 70, op: 145 };
const listHover = { ...listAnimation, ip: 70, op: 130 };

const menu = [
  { name: "Overview", icon: "analytics", animation: chartEntrance },
  { name: "Workflows", icon: "share", animation: shareHover },
  { name: "Subscribers", icon: "groups", animation: groupsAnimation },
  {
    name: "Broadcasts",
    icon: "mail-envelope-close",
    animation: envelopeAnimation,
  },
  { name: "Activity", icon: "view-list", animation: listHover },
  { name: "Settings", icon: "settings-cog", animation: settingsAnimation },
] as const;

function Workspace({
  user,
  email,
  image,
}: {
  user: string;
  email: string;
  image?: string | null;
}) {
  const router = useRouter();
  const [showCreate, setCreating] = useState<boolean>();
  const [editorDirty, setEditorDirty] = useState(false);
  const [settingsWarning, setSettingsWarning] = useState("");
  const canLeave = () =>
    settingsWarning
      ? window.confirm(settingsWarning)
      : !editorDirty || window.confirm("Discard unsaved email changes?");
  const guardLink = (event: { preventDefault: () => void }) => {
    if (!canLeave()) event.preventDefault();
  };
  const account = router.pathname.startsWith("/account/");
  const profile = useGetCurrentUser({
    query: {
      queryKey: ["account", user, "profile"],
      enabled: account && !!user,
      retry: false,
    },
  });
  const scoped = router.pathname !== "/overview";
  const editing =
    !account &&
    (router.pathname.endsWith("/[workflowId]") ||
      router.pathname.endsWith("/[workflowId]/runs") ||
      router.pathname.includes("/[workflowId]/runs/[publicId]") ||
      typeof router.query.workflowId === "string");
  const broadcastPage = router.pathname.endsWith("/broadcasts/[broadcastId]");
  const subscriberActivity = router.pathname.endsWith(
    "/subscribers/[subscriberPublicId]/activity",
  );
  const subscriberPage =
    subscriberActivity ||
    router.pathname.endsWith("/subscribers/[subscriberPublicId]");
  const subscriberId =
    subscriberPage && typeof router.query.subscriberPublicId === "string"
      ? router.query.subscriberPublicId
      : undefined;
  const runId =
    router.pathname.includes("/activity/runs/[publicId]") &&
    typeof router.query.publicId === "string"
      ? router.query.publicId
      : undefined;
  const requestsPage = router.pathname.endsWith("/activity/requests");
  const slug = editing
    ? "workflows"
    : scoped
      ? router.pathname.split("/[environmentPublicId]/")[1]?.split("/")[0]
      : router.query.view;
  const section =
    menu.find(
      (item) =>
        item.name.toLowerCase() === (slug === "logs" ? "activity" : slug),
    )?.name ?? "Overview";
  const [animation, replay] = useState({ icon: "", index: 0 });
  const [collapsed, collapse] = useState(false);
  useIsomorphicLayoutEffect(() => {
    try {
      collapse(localStorage.getItem("subscriber.sidebar-collapsed") === "true");
    } catch {
      /* Storage can be disabled. */
    }
  }, []);
  const toggleCollapse = () => {
    collapse(!collapsed);
    try {
      localStorage.setItem("subscriber.sidebar-collapsed", String(!collapsed));
    } catch {
      /* Keep the in-memory selection. */
    }
  };
  const result = useGetWorkspaces({
    query: {
      enabled: Boolean(user),
      queryKey: ["dashboard", user, "workspaces"],
    },
  });
  const items = result.data?.status === 200 ? result.data.data : [];
  const firstWorkspace =
    result.data?.status === 200 &&
    !items.length &&
    !router.query.workspacePublicId;
  const creating = showCreate ?? (router.isReady && firstWorkspace && !account);
  useEffect(() => {
    const close = () => setCreating(false);
    router.events.on("routeChangeComplete", close);
    return () => router.events.off("routeChangeComplete", close);
  }, [router.events]);
  const workspace = router.query.workspacePublicId
    ? items.find((item) => item.publicId === router.query.workspacePublicId)
    : items[0];
  const workspaceId = workspace?.publicId ?? "";
  const accountSearch = accountSearchParams(router.query, workspaceId);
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
  const preferenceKey = `subscriber.environment:${user}:${workspaceId}`;
  const requested = router.query.environmentPublicId;
  let remembered: string | null = null;
  if (router.isReady && requested === undefined && workspaceId) {
    try {
      remembered = localStorage.getItem(preferenceKey);
    } catch {
      /* Default to the first environment. */
    }
  }
  const labelledWorkspaces = switcherLabels(items);
  const labelledWorkspace = labelledWorkspaces.find(
    (item) => item.publicId === workspaceId,
  );
  const labelledChoices = switcherLabels(choices);
  const environment = selectEnvironment(
    labelledChoices,
    requested,
    remembered,
    environments.isSuccess && environments.fetchStatus === "idle",
  );
  const loadingEnvironments =
    environments.isPending ||
    (!environment && environments.fetchStatus !== "idle");
  const contextPending =
    result.isPending || (Boolean(workspace) && loadingEnvironments);
  const envId = environment?.publicId ?? "";
  const viewKey =
    typeof router.query.environmentPublicId === "string"
      ? router.query.environmentPublicId
      : envId;
  useEffect(() => {
    if (!router.isReady || !envId || !workspaceId || requested !== envId)
      return;
    try {
      localStorage.setItem(preferenceKey, envId);
    } catch {
      /* Explicit links still work without storage. */
    }
  }, [router.isReady, envId, workspaceId, requested, preferenceKey]);
  const settingsTab = settingsTabFor(
    router.pathname,
    !scoped ? router.query.tab : undefined,
  );
  const workspaceSettings =
    settingsTab === "general" ||
    settingsTab === "members" ||
    settingsTab === "environments";
  const showSection =
    !!environment ||
    contextPending ||
    (section === "Settings" && workspaceSettings);
  function destination(
    name: (typeof menu)[number]["name"],
    envId = environment?.publicId,
    wsId = workspaceId,
    tab = settingsTab,
  ) {
    if (wsId && envId)
      return `/workspaces/${encodeURIComponent(wsId)}/environments/${encodeURIComponent(envId)}/${name === "Settings" ? `settings/${tab}` : name.toLowerCase()}`;
    const query = new URLSearchParams();
    if (wsId) query.set("workspacePublicId", wsId);
    if (envId) query.set("environmentPublicId", envId);
    if (name === "Settings" && tab !== "general") query.set("tab", tab);
    if (name !== "Overview") query.set("view", name.toLowerCase());
    return query.size ? `/overview?${query}` : "/overview";
  }
  function switchTarget(id: string, wsId = workspaceId) {
    const target = destination(section, id, wsId);
    if (section === "Activity" && requests)
      return id ? target + "/requests" : target + "&tab=requests";
    return target;
  }
  // Resolve existing bookmarks to the canonical nested routes.
  const legacyRequests =
    section === "Activity" && router.query.tab === "requests";
  const legacyActivity = subscriberId && router.query.tab === "activity";
  const requests = requestsPage || slug === "logs" || legacyRequests;
  const sectionUrl =
    destination(section) +
    (requests
      ? "/requests"
      : legacyActivity
        ? "/" + encodeURIComponent(subscriberId) + "/activity"
        : "");
  useEffect(() => {
    if (
      router.isReady &&
      envId &&
      !creating &&
      !account &&
      (!scoped || slug === "logs" || legacyRequests || legacyActivity)
    )
      void router.replace(sectionUrl);
  }, [
    router,
    scoped,
    slug,
    envId,
    creating,
    account,
    sectionUrl,
    legacyRequests,
    legacyActivity,
  ]);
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
                workspace={labelledWorkspace}
                availableWorkspaces={labelledWorkspaces}
                environment={environment}
                environments={labelledChoices}
                isLoading={contextPending}
                onCreateWorkspace={() => {
                  closeSideNav();
                  setCreating(true);
                }}
                switchEnvironment={(id) => {
                  if (
                    id !== envId &&
                    ((section === "Settings" && settingsTab === "general") ||
                      canLeave())
                  )
                    void router.push(switchTarget(id));
                  closeSideNav();
                }}
                isCollapsed={collapsed}
                switchWorkspace={(item) => {
                  if (item.publicId !== workspaceId && canLeave())
                    void router.push(switchTarget("", item.publicId));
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
                    aria-current={
                      !account && section === item.name ? "page" : undefined
                    }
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
                    className={`group flex h-[34px] w-full items-center gap-2 rounded-md p-1.5 font-medium hover:bg-light-200 dark:hover:bg-dark-200 ${!account && section === item.name ? "bg-border/60" : ""} ${collapsed ? "md:justify-center" : ""}`}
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
              <PlanUsageCard
                admin={!!workspace?.canDelete}
                key={workspaceId}
                workspaceId={workspaceId}
                user={user}
                collapsed={collapsed}
              />
            )}
            {!user ? (
              <div aria-label="Loading account" className="p-1.5">
                <div className="h-6 w-3/4 rounded bg-border motion-safe:animate-pulse" />
              </div>
            ) : (
              <AccountMenu
                email={email}
                image={profile.data ? profile.data.data.image : image}
                href={"/account/general" + accountSearch}
                onNavigate={(event) => {
                  guardLink(event);
                  closeSideNav();
                }}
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
          broadcastPage || editing
            ? "h-full min-w-0"
            : "m-auto h-full max-w-[1100px] p-8 px-5 md:px-10 md:py-12 lg:px-28"
        }
      >
        {creating && (
          <CreateWorkspace
            user={user}
            canLeave={() => {
              if (!canLeave()) return false;
              setCreating(true);
              return true;
            }}
            onClose={() => setCreating(false)}
          />
        )}
        {account ? (
          user && (
            <AccountSettings
              user={user}
              connected={router.pathname === "/account/connected-apps"}
              search={accountSearch}
              profile={profile.data?.data}
              failed={profile.isError}
              retry={() => void profile.refetch()}
              guardLink={guardLink}
              onLeaveWarning={setSettingsWarning}
            />
          )
        ) : workspace || contextPending ? (
          <>
            {!showSection && <DashboardHeader title={section} />}
            {showSection ? (
              broadcastPage ? (
                environment && typeof router.query.broadcastId === "string" ? (
                  <BroadcastEditor
                    email={email}
                    key={envId}
                    id={router.query.broadcastId}
                    environment={envId}
                    user={user}
                    href={destination("Broadcasts")}
                    onDirtyChange={setEditorDirty}
                  />
                ) : (
                  <BroadcastSkeleton />
                )
              ) : editing ? (
                environment ? (
                  <WorkflowEditor key={envId} onDirtyChange={setEditorDirty} />
                ) : (
                  <WorkflowEditorSkeleton />
                )
              ) : section === "Settings" ? (
                <Settings
                  tab={settingsTab}
                  workspaceLabel={labelledWorkspace?.name}
                  workspace={workspace}
                  onLeaveWarning={setSettingsWarning}
                  guardLink={guardLink}
                  href={(tab) =>
                    destination("Settings", envId, workspaceId, tab)
                  }
                  key={workspaceSettings ? workspaceId : viewKey}
                  environment={envId}
                  user={user}
                  environments={choices}
                  loading={loadingEnvironments}
                  environmentName={environment?.name}
                  retry={
                    environments.isError
                      ? () => void environments.refetch()
                      : undefined
                  }
                  environmentHref={(id) =>
                    destination("Settings", id, workspaceId, "environments")
                  }
                />
              ) : section === "Subscribers" ? (
                <SubscriberList
                  href={destination("Subscribers")}
                  subscriberId={subscriberId}
                  activity={subscriberActivity}
                  key={viewKey}
                  workspace={workspaceId}
                  environment={envId}
                  user={user}
                />
              ) : section === "Activity" ? (
                <ActivityLog
                  key={viewKey + (requests ? "/requests" : "/runs")}
                  href={destination("Activity")}
                  workflowsHref={destination("Workflows")}
                  subscribersHref={destination("Subscribers")}
                  broadcastsHref={destination("Broadcasts")}
                  runId={runId}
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
              ) : section === "Broadcasts" ? (
                <BroadcastList
                  key={viewKey}
                  environment={envId}
                  user={user}
                  href={destination("Broadcasts")}
                />
              ) : (
                <Overview
                  integrationsHref={destination(
                    "Settings",
                    envId,
                    workspaceId,
                    "integrations",
                  )}
                  activityHref={destination("Activity")}
                  subscribersHref={destination("Subscribers")}
                  workflowsHref={destination("Workflows")}
                  broadcastsHref={destination("Broadcasts")}
                  key={viewKey}
                  environment={envId}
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
            <h1 className="mb-6 text-base font-semibold tracking-tight">
              {section}
            </h1>
            {firstWorkspace ? (
              <button
                className="rounded-md border px-3 py-2 text-xs"
                onClick={() => setCreating(true)}
              >
                Create workspace
              </button>
            ) : result.isError ? (
              <>
                <p>Couldn’t load your workspaces.</p>
                <button
                  className="mt-3 text-xs underline"
                  onClick={() => void result.refetch()}
                >
                  Retry
                </button>
              </>
            ) : (
              <>
                <p>Workspace unavailable.</p>
                <Link
                  href="/overview"
                  className="mt-3 inline-block text-xs underline"
                >
                  Back to overview
                </Link>
              </>
            )}
          </>
        )}
      </div>
    </DashboardLayout>
  );
}
