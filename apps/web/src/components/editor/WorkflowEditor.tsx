import Head from "next/head";
import Link from "next/link";
import { useRouter } from "next/router";
import { Switch } from "@headlessui/react";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { TbArrowLeft, TbMail, TbWebhook } from "react-icons/tb";
import { z } from "zod";

import type {
  getWorkflowResponse,
  ListWorkflowsResponseDtoWorkflowsItem,
  ListWorkflowsResponseDtoWorkflowsItemStepsItem,
  UpdateWorkflowDtoStepsItem,
} from "@subscriber.dev/api-client/hooks";
import { setEnvironmentId } from "@subscriber.dev/api-client/environment";
import {
  getGetWorkflowQueryKey,
  getListIntegrationsQueryKey,
  getListWorkflowsQueryKey,
  getWorkflow,
  useGetWorkflow,
  useListIntegrations,
  useListWorkflows,
  useUpdateWorkflow,
} from "@subscriber.dev/api-client/hooks";
import { authClient } from "@subscriber.dev/auth/client";
import { hasEmailBody } from "@subscriber.dev/shared/utils";

import { monoStack } from "~/components/Marketing";
import { PageHead } from "~/components/PageHead";
import { useErrorToast } from "~/components/Toast";
import { WorkflowEditorSkeleton } from "~/components/WorkflowEditorSkeleton";
import { errorMessage } from "../errorMessage";
import { ListPicker } from "../Lists";
import { RecentWorkflowRuns } from "../RecentWorkflowRuns";
import {
  EditorSettings,
  SettingsToggle,
  useEditorSettings,
} from "./EditorSettings";
import { EmailComposer } from "./EmailComposer";
import { TestEmailDialog } from "./TestEmailDialog";
import { useUnsavedEmail } from "./useUnsavedEmail";
import {
  AddStep,
  StepDelay,
  SubjectText,
  WorkflowEvents,
  WorkflowSubject,
} from "./WorkflowControls";

type Workflow = Pick<
  ListWorkflowsResponseDtoWorkflowsItem,
  | "name"
  | "publicId"
  | "draftRevision"
  | "status"
  | "steps"
  | "channels"
  | "key"
  | "triggers"
  | "exitConditions"
>;
type Step = ListWorkflowsResponseDtoWorkflowsItemStepsItem;

// Step replacement issues new public IDs. Refresh masked URLs by local identity
// without replacing the editor or changing URLs typed during the save.
function refreshWebhookAliases(
  current: Workflow,
  submitted: Workflow,
  result: Workflow,
) {
  const replacements = new Map<string, { before: string; after: string }>();
  for (const step of submitted.steps) {
    if (step.type !== "webhook" || !step.url?.includes("/***")) continue;
    const after = result.steps[step.stepOrder]?.url;
    if (after && after !== step.url)
      replacements.set(step.publicId, { before: step.url, after });
  }
  if (!replacements.size) return current;
  return {
    ...current,
    steps: current.steps.map((step) => {
      const match = replacements.get(step.publicId);
      return match && step.url === match.before
        ? { ...step, url: match.after }
        : step;
    }),
  };
}

function mergeDraft(
  base: Workflow,
  local: Workflow,
  remote: Workflow,
  stored: Workflow,
) {
  const conflicts: string[] = [];
  function merge<T>(
    label: string,
    before: T,
    edited: T,
    latest: T,
    previous = before,
  ) {
    const original = JSON.stringify(before);
    const change = JSON.stringify(edited);
    if (change === original) return latest;
    const fresh = JSON.stringify(latest);
    if (fresh !== JSON.stringify(previous) && fresh !== change)
      conflicts.push(label);
    return edited;
  }
  const workflow = {
    ...remote,
    name: merge("name", base.name, local.name, remote.name),
    key: merge("key", base.key, local.key, remote.key),
    steps: merge("steps", base.steps, local.steps, remote.steps, stored.steps),
    triggers: merge("triggers", base.triggers, local.triggers, remote.triggers),
    exitConditions: merge(
      "exit conditions",
      base.exitConditions,
      local.exitConditions,
      remote.exitConditions,
    ),
    channels: {
      email: {
        fromName: merge(
          "sender",
          base.channels.email?.fromName ?? "",
          local.channels.email?.fromName ?? "",
          remote.channels.email?.fromName ?? "",
        ),
        replyTo: merge(
          "reply-to",
          base.channels.email?.replyTo ?? "",
          local.channels.email?.replyTo ?? "",
          remote.channels.email?.replyTo ?? "",
        ),
      },
    },
  };
  return { workflow, conflicts };
}

const button =
  "rounded-md border-border hover:bg-background-50 border px-3 py-2 disabled:opacity-50";

function emailSteps(workflow: Workflow) {
  return workflow.steps.filter((step) => step.type === "email");
}

export default function WorkflowEditor({
  onDirtyChange,
}: { onDirtyChange?: (dirty: boolean) => void } = {}) {
  const router = useRouter();
  const { data: session, isPending } = authClient.useSession();
  const scoped = typeof router.query.workspacePublicId === "string";
  const envParam =
    router.query.environmentPublicId ?? router.query.environmentId;
  const environmentId = typeof envParam === "string" ? envParam : "";
  setEnvironmentId(environmentId || undefined);
  const workflowId = Array.isArray(router.query.workflowId)
    ? router.query.workflowId[0]
    : typeof router.query.workflowId === "string"
      ? router.query.workflowId
      : undefined;
  const legacyNew = scoped && workflowId === "new";
  useEffect(() => {
    if (legacyNew)
      void router.replace(
        router.asPath.split("?")[0]?.replace(/\/new$/, "") ?? "/overview",
      );
  }, [legacyNew, router]);
  const stepOrder =
    typeof router.query.step === "string" ? Number(router.query.step) : null;

  useEffect(() => {
    if (router.isReady && !isPending && !session) {
      void router.replace(`/auth?next=${encodeURIComponent(router.asPath)}`);
    }
  }, [router, isPending, session]);

  const workflows = useListWorkflows(
    { limit: 100 },
    {
      query: {
        enabled: Boolean(environmentId && session && !workflowId),
        refetchOnMount: "always",
        refetchOnWindowFocus: false,
        queryKey: [environmentId, ...getListWorkflowsQueryKey({ limit: 100 })],
      },
    },
  );
  const list = (
    workflows.data?.status === 200 ? workflows.data.data.workflows : []
  ).filter((workflow) => emailSteps(workflow).length > 0);
  const detail = useGetWorkflow(workflowId ?? "", {
    query: {
      refetchOnMount: "always",
      refetchOnWindowFocus: false,
      enabled: Boolean(!legacyNew && workflowId && environmentId && session),
      queryKey: [environmentId, ...getGetWorkflowQueryKey(workflowId ?? "")],
    },
  });
  const workflow = workflowId
    ? detail.data?.status === 200
      ? detail.data.data
      : undefined
    : list[0];
  const activeQuery = workflowId ? detail : workflows;
  const panel = useEditorSettings();
  return (
    <div
      style={{ fontFamily: monoStack }}
      className="flex min-h-full min-w-0 flex-col text-xs text-foreground"
    >
      <PageHead
        title={
          workflow
            ? workflow.name + " · subscriber.dev"
            : "Workflow · subscriber.dev"
        }
      />
      <Head>
        <meta name="robots" content="noindex" />
      </Head>
      {!session || activeQuery.isPending || !activeQuery.isFetchedAfterMount ? (
        <WorkflowEditorSkeleton />
      ) : activeQuery.isError || !workflow ? (
        <p className="p-6">
          Couldn’t load workflow.{" "}
          <button
            type="button"
            className="underline"
            onClick={() => void activeQuery.refetch()}
          >
            Retry
          </button>
        </p>
      ) : (
        <WorkflowPane
          key={workflow.publicId}
          panel={panel}
          onDirtyChange={onDirtyChange}
          scoped={scoped}
          environmentId={environmentId}
          workflow={workflow}
          stepOrder={stepOrder}
          user={session.user.id}
          userEmail={session.user.email}
        />
      )}
    </div>
  );
}

function WorkflowPane({
  panel,
  onDirtyChange,
  scoped,
  environmentId,
  workflow: initial,
  stepOrder,
  user,
  userEmail,
}: {
  panel: ReturnType<typeof useEditorSettings>;
  onDirtyChange?: (dirty: boolean) => void;
  scoped: boolean;
  environmentId: string;
  workflow: Workflow;
  stepOrder: number | null;
  user: string;
  userEmail: string;
}) {
  const [testing, setTesting] = useState(false);
  const [saved, setSaved] = useState(initial);
  // The mounted editor keeps its own step IDs. Compare server snapshots on recovery.
  const stored = useRef(initial);
  const [workflow, setWorkflow] = useState(initial);
  const step =
    workflow.steps.find((item) => item.stepOrder === stepOrder) ??
    workflow.steps.find((item) => item.type === "email") ??
    workflow.steps[0];
  const isDraft = saved.status === "draft";
  const isNew = !!step && (isDraft || step.stepOrder >= saved.steps.length);
  const isEmail = step?.type === "email";
  const queryClient = useQueryClient();
  const layout = step?.layout ?? "default";
  const subject = step?.subject ?? "";
  const body = step?.body ?? "";
  const previewText = step?.previewText ?? "";
  const [fromName, setFromName] = useState(
    initial.channels.email?.fromName ?? "",
  );
  const [replyTo, setReplyTo] = useState(initial.channels.email?.replyTo ?? "");
  function editStep(values: Partial<Step>) {
    setNotice(null);
    setWorkflow((current) => ({
      ...current,
      steps: current.steps.map((item) =>
        item.stepOrder === step?.stepOrder ? { ...item, ...values } : item,
      ),
    }));
  }
  const router = useRouter();
  const runId =
    router.pathname.includes("/[workflowId]/runs/[publicId]") &&
    typeof router.query.publicId === "string"
      ? router.query.publicId
      : Array.isArray(router.query.workflowId) &&
          router.query.workflowId[1] === "runs"
        ? router.query.workflowId[2]
        : undefined;
  const runsPage =
    Boolean(runId) ||
    router.pathname.endsWith("/[workflowId]/runs") ||
    (Array.isArray(router.query.workflowId) &&
      router.query.workflowId[1] === "runs");
  const runs = !isDraft && runsPage;
  const path = router.asPath.split(/[?#]/)[0] ?? "";
  const editorPath = scoped
    ? runsPage
      ? path.replace(/(\/workflows\/[^/]+)\/runs(?:\/.*)?$/, "$1")
      : path
    : "/editor/" +
      encodeURIComponent(environmentId) +
      "/" +
      encodeURIComponent(workflow.publicId);
  const stepQuery = stepOrder === null ? "" : "?step=" + String(stepOrder);
  const showError = useErrorToast();
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 3000);
    return () => clearTimeout(timer);
  }, [notice]);

  const update = useUpdateWorkflow();
  const [activating, setActivating] = useState(false);
  const [failed, setFailed] = useState<{
    workflow: Workflow;
    fromName: string;
    replyTo: string;
    message: string;
  }>();
  const saveError =
    failed?.workflow === workflow &&
    failed.fromName === fromName &&
    failed.replyTo === replyTo
      ? failed.message
      : undefined;
  const saving = useRef(false);
  const [conflict, setConflict] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const disabled = recovering || activating || (!isDraft && update.isPending);
  const integrations = useListIntegrations({
    query: {
      enabled: isEmail,
      queryKey: [environmentId, ...getListIntegrationsQueryKey()],
    },
  });
  const sender = (
    integrations.data?.status === 200 ? integrations.data.data.integrations : []
  )
    .filter((integration) => typeof integration.fromEmail === "string")
    .sort((a, b) => a.priority - b.priority)[0] as
    { fromEmail: string; fromName?: string; replyTo?: string } | undefined;

  const stepsChanged =
    workflow.steps !== saved.steps &&
    JSON.stringify(workflow.steps) !== JSON.stringify(saved.steps);
  const exitsChanged =
    workflow.exitConditions !== saved.exitConditions &&
    JSON.stringify(workflow.exitConditions) !==
      JSON.stringify(saved.exitConditions);
  const senderChanged =
    fromName !== (saved.channels.email?.fromName ?? "") ||
    replyTo !== (saved.channels.email?.replyTo ?? "");
  const statusChanged = workflow.status !== saved.status;
  const dirty =
    workflow.name !== saved.name ||
    workflow.key !== saved.key ||
    (workflow.triggers !== saved.triggers &&
      JSON.stringify(workflow.triggers) !== JSON.stringify(saved.triggers)) ||
    statusChanged ||
    stepsChanged ||
    exitsChanged ||
    senderChanged;
  useUnsavedEmail(dirty, onDirtyChange);
  const invalidReply =
    !!replyTo.trim() && !z.email().safeParse(replyTo.trim()).success;
  const content = useMemo(
    () => ({
      subject,
      body,
      layout,
      previewText: previewText.trim() || undefined,
      fromName: fromName.trim() || undefined,
      replyTo: replyTo.trim() || undefined,
    }),
    [subject, body, layout, previewText, fromName, replyTo],
  );

  async function recover(reapply: boolean) {
    if (recovering) return;
    if (
      !reapply &&
      dirty &&
      !window.confirm("Discard your local edits and load the latest workflow?")
    )
      return;
    setRecovering(true);
    try {
      const response = await getWorkflow(workflow.publicId, {
        headers: { "x-environment-id": environmentId },
      });
      if (response.status !== 200) throw new Error("Couldn’t reload workflow.");
      const latest = response.data;
      let next: Workflow = latest;
      if (reapply) {
        if (latest.status !== "draft") {
          showError(
            "This workflow is no longer a draft. Copy your changes before reloading.",
          );
          return;
        }
        const merged = mergeDraft(
          saved,
          { ...workflow, channels: { email: { fromName, replyTo } } },
          latest,
          stored.current,
        );
        if (merged.conflicts.length) {
          showError(
            "Both versions changed the following fields. Copy your edits before reloading. " +
              merged.conflicts.join(", "),
          );
          return;
        }
        next = merged.workflow;
      }
      stored.current = latest;
      setSaved(latest);
      setWorkflow(next);
      setFromName(next.channels.email?.fromName ?? "");
      setReplyTo(next.channels.email?.replyTo ?? "");
      setConflict(false);
      setFailed(undefined);
      queryClient.setQueryData(
        [environmentId, ...getGetWorkflowQueryKey(latest.publicId)],
        response,
      );
      setNotice(
        reapply
          ? "Edits reapplied to the latest draft."
          : "Latest workflow loaded.",
      );
    } catch (error) {
      showError(errorMessage(error, "Couldn’t reload workflow."));
    } finally {
      setRecovering(false);
    }
  }

  const save = useCallback(
    async (activate = false) => {
      if (
        conflict ||
        (!dirty && !activate) ||
        saving.current ||
        disabled ||
        invalidReply
      )
        return;
      if (isDraft && (!workflow.name.trim() || !workflow.key.trim())) {
        showError(
          !workflow.name.trim()
            ? "Enter a workflow name."
            : "Enter a workflow key in Settings.",
        );
        return;
      }
      setNotice(null);
      const invalid =
        (activate || (!isDraft && stepsChanged)) &&
        workflow.steps.find((item) =>
          item.type === "email"
            ? !item.subject?.trim() || !hasEmailBody(item.body)
            : !item.body?.trim() ||
              !item.url?.startsWith("https://") ||
              !URL.canParse(item.url),
        );
      if (invalid) {
        showError(
          "Step " +
            (invalid.stepOrder + 1) +
            (invalid.type === "email"
              ? " needs a subject and message."
              : " needs an HTTPS URL and a payload."),
        );
        void router.replace(
          { pathname: editorPath, query: { step: String(invalid.stepOrder) } },
          undefined,
          { shallow: true, scroll: false },
        );
        return;
      }
      const steps = stepsChanged
        ? workflow.steps.map((item): UpdateWorkflowDtoStepsItem =>
            item.type === "email"
              ? {
                  type: "email",
                  delayMs: item.delayMs,
                  subject: item.subject ?? "",
                  body: item.body ?? "",
                  layout: item.layout ?? "default",
                  listId: item.listId,
                  previewText: item.previewText,
                }
              : {
                  type: "webhook",
                  delayMs: item.delayMs,
                  url: item.url ?? "",
                  body: item.body ?? "",
                },
          )
        : undefined;
      if (activate && !workflow.steps.length) {
        showError("Add a step before activation.");
        return;
      }
      saving.current = true;
      setActivating(activate);
      setFailed(undefined);
      try {
        const settings = {
          channels: senderChanged
            ? {
                email: { fromName: content.fromName, replyTo: content.replyTo },
              }
            : undefined,
          exitConditions: exitsChanged
            ? workflow.exitConditions.map(({ source, event }) => ({
                source,
                event,
              }))
            : undefined,
        };
        const result = await update.mutateAsync({
          workflowId: workflow.publicId,
          data: {
            ...settings,
            steps,
            ...(isDraft
              ? {
                  name: workflow.name.trim(),
                  key: workflow.key.trim(),
                  draftRevision: saved.draftRevision,
                  triggers: workflow.triggers.map(({ source, event }) => ({
                    source,
                    event,
                  })),
                  status: activate ? "active" : undefined,
                }
              : {
                  status:
                    statusChanged && workflow.status !== "draft"
                      ? workflow.status
                      : undefined,
                }),
          },
        });
        if (result.status !== 200) throw new Error("Couldn’t save workflow.");
        stored.current = result.data;
        if (isDraft && !activate) {
          // Keep the composer mounted and preserve edits typed while this request was in flight.
          const submitted = refreshWebhookAliases(
            workflow,
            workflow,
            result.data,
          );
          if (submitted !== workflow)
            setWorkflow((current) =>
              refreshWebhookAliases(current, workflow, result.data),
            );
          setSaved({
            ...submitted,
            draftRevision: result.data.draftRevision,
            channels: {
              email: {
                fromName: fromName || undefined,
                replyTo: replyTo || undefined,
              },
            },
          });
        } else {
          setSaved(result.data);
          setWorkflow(result.data);
          setFromName(result.data.channels.email?.fromName ?? "");
          setReplyTo(result.data.channels.email?.replyTo ?? "");
          setNotice(activate ? "Workflow activated" : "Changes saved");
        }
        const detailKey = [
          environmentId,
          ...getGetWorkflowQueryKey(result.data.publicId),
        ];
        queryClient.setQueryData<getWorkflowResponse>(detailKey, (current) =>
          current?.status === 200
            ? {
                ...current,
                data: {
                  ...current.data,
                  ...result.data,
                  draftRevision: result.data.draftRevision,
                },
              }
            : current,
        );
        void Promise.all([
          queryClient.invalidateQueries({
            queryKey: [environmentId, ...getListWorkflowsQueryKey()],
          }),
          queryClient.invalidateQueries({
            queryKey: ["dashboard", user, environmentId, "workflows"],
          }),
        ]);
      } catch (error) {
        const message = errorMessage(error, "Couldn’t save changes.");
        if (
          error &&
          typeof error === "object" &&
          "code" in error &&
          error.code === "WORKFLOW_CHANGED"
        ) {
          setConflict(true);
        } else if (isDraft && !activate)
          setFailed({ workflow, fromName, replyTo, message });
        showError(message);
      } finally {
        saving.current = false;
        setActivating(false);
      }
    },
    [
      dirty,
      conflict,
      disabled,
      showError,
      saved.draftRevision,
      fromName,
      replyTo,
      isDraft,
      update,
      invalidReply,
      workflow,
      stepsChanged,
      statusChanged,
      senderChanged,
      content.fromName,
      content.replyTo,
      exitsChanged,
      queryClient,
      user,
      environmentId,
      editorPath,
      router,
    ],
  );

  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  }, [save]);
  useEffect(() => {
    if (
      !isDraft ||
      conflict ||
      !dirty ||
      update.isPending ||
      invalidReply ||
      saveError ||
      !workflow.name.trim() ||
      !workflow.key.trim()
    )
      return;
    const timer = window.setTimeout(() => void saveRef.current(), 700);
    return () => window.clearTimeout(timer);
  }, [
    isDraft,
    conflict,
    dirty,
    update.isPending,
    invalidReply,
    saveError,
    workflow,
    fromName,
    replyTo,
    saved,
  ]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "s") {
        event.preventDefault();
        if (!testing) void save();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [save, testing]);

  function canLeave() {
    return !dirty || window.confirm("Discard unsaved email changes?");
  }
  function selectStep(order: number) {
    setNotice(null);
    if (runsPage || order !== step?.stepOrder) {
      void router.replace(
        { pathname: editorPath, query: { step: String(order) } },
        undefined,
        { shallow: true, scroll: false },
      );
    }
    if (!panel.wide) panel.showSettings(false);
  }
  function addStep(type: "email" | "webhook") {
    const order = workflow.steps.length;
    const next: Step = {
      type,
      stepOrder: order,
      publicId: crypto.randomUUID(),
      delayMs: 0,
      ...(type === "email"
        ? { subject: "", body: "", layout: "default" as const }
        : { url: "", body: "" }),
    };
    setWorkflow({ ...workflow, steps: [...workflow.steps, next] });
    selectStep(order);
  }
  function discardStep(order: number) {
    const steps = workflow.steps
      .filter((item) => item.stepOrder !== order)
      .map((item, index) =>
        item.stepOrder === index ? item : { ...item, stepOrder: index },
      );
    setWorkflow({ ...workflow, steps });
    selectStep(Math.max(0, order - 1));
  }
  const backHref = scoped ? editorPath.replace(/\/[^/]+$/, "") : "/";

  const input = "w-full rounded-md border bg-background px-3 py-2";
  return (
    <>
      {testing && (
        <TestEmailDialog
          email={userEmail}
          content={content}
          environment={environmentId}
          onClose={() => setTesting(false)}
          onSent={(address) => {
            setTesting(false);
            setNotice("Test email sent to " + address + ".");
          }}
        />
      )}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-4 md:px-6">
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
          <Link
            href={backHref}
            onNavigate={(event) => {
              if (!canLeave()) event.preventDefault();
            }}
            className="inline-flex items-center gap-1.5 text-muted-foreground hover:text-foreground"
          >
            <TbArrowLeft size={14} />
            {scoped ? "Workflows" : "subscriber.dev"}
          </Link>
          {isDraft ? (
            <input
              aria-label="Workflow name"
              className="max-w-full min-w-0 rounded border border-transparent bg-transparent px-1 py-1 text-sm font-semibold hover:border-border focus:border-border"
              disabled={disabled}
              maxLength={255}
              onFocus={(event) => {
                if (workflow.name === "Untitled workflow")
                  event.currentTarget.select();
              }}
              placeholder="Workflow name"
              value={workflow.name}
              onChange={(event) => {
                const name = event.target.value;
                setNotice(null);
                setWorkflow((current) => ({
                  ...current,
                  name,
                }));
              }}
            />
          ) : (
            <h1 className="min-w-0 text-sm font-semibold wrap-anywhere">
              {workflow.name}
            </h1>
          )}
          <span className="rounded-md border px-2 py-1 capitalize">
            {isDraft ? workflow.status : saved.status}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2 max-sm:w-full">
          {!scoped && (
            <button
              onClick={() => {
                if (canLeave()) void authClient.signOut();
              }}
            >
              Log out
            </button>
          )}
          {(!runs || dirty) && (
            <>
              {isDraft ? (
                <span role="status" className="text-muted-foreground">
                  {saveError ? (
                    <button
                      type="button"
                      className="underline"
                      onClick={() => void save()}
                    >
                      Retry save
                    </button>
                  ) : update.isPending ? (
                    "Saving…"
                  ) : dirty ? (
                    "Unsaved changes"
                  ) : (
                    "Saved"
                  )}
                </span>
              ) : (
                dirty && (
                  <span className="mr-1 text-muted-foreground max-sm:sr-only">
                    Unsaved changes
                  </span>
                )
              )}
              {isEmail && !runs && (
                <button
                  type="button"
                  className={button}
                  disabled={disabled || integrations.isPending}
                  onClick={() => {
                    if (!subject.trim() || !hasEmailBody(body))
                      showError(
                        "Enter a subject and message before sending a test.",
                      );
                    else if (invalidReply) panel.showSettings(true);
                    else if (!sender?.fromEmail)
                      showError("Connect an email provider to send a test.");
                    else {
                      setNotice(null);
                      setTesting(true);
                    }
                  }}
                >
                  Send test
                </button>
              )}
              <button
                type="button"
                onClick={() => void save(isDraft)}
                disabled={
                  conflict ||
                  (!isDraft && !dirty) ||
                  disabled ||
                  update.isPending ||
                  invalidReply
                }
                className="rounded-md bg-foreground px-3 py-2 text-background disabled:opacity-40"
              >
                {disabled ? "Saving…" : isDraft ? "Activate" : "Save changes"}
              </button>
            </>
          )}
          <SettingsToggle panel={panel} label="Workflow settings" />
        </div>
      </header>
      <div className="flex min-w-0 flex-1 items-stretch">
        <div className="min-w-0 flex-1 px-5 py-6 md:px-6 lg:px-8">
          <div className="flex w-full min-w-0 flex-col gap-5">
            {!isDraft && (
              <nav aria-label="Workflow views" className="flex gap-5 border-b">
                {["Editor", "Recent runs"].map((label, index) => (
                  <Link
                    key={label}
                    href={editorPath + (index === 1 ? "/runs" : "") + stepQuery}
                    replace
                    scroll={false}
                    aria-current={runs === (index === 1) ? "page" : undefined}
                    className="-mb-px border-b-2 border-transparent pb-3 text-muted-foreground hover:text-foreground aria-[current=page]:border-foreground aria-[current=page]:text-foreground"
                  >
                    {label}
                  </Link>
                ))}
              </nav>
            )}
            {conflict && (
              <div
                role="alert"
                className="flex flex-wrap items-center gap-3 rounded-lg border p-3"
              >
                <span>
                  This workflow changed elsewhere. Your edits are still here.
                </span>
                {isDraft && dirty && (
                  <button
                    type="button"
                    disabled={recovering}
                    className="underline"
                    onClick={() => void recover(true)}
                  >
                    Reapply edits
                  </button>
                )}
                <button
                  type="button"
                  disabled={recovering}
                  className="underline"
                  onClick={() => void recover(false)}
                >
                  Reload latest
                </button>
              </div>
            )}
            {notice && <p role="status">{notice}</p>}
            {invalidReply && (
              <button
                className="text-left text-red-600 underline"
                onClick={() => panel.showSettings(true)}
              >
                Check reply-to address
              </button>
            )}
            {runs && (
              <RecentWorkflowRuns
                runId={runId}
                runsHref={editorPath + "/runs"}
                stepQuery={stepQuery}
                subscribersHref={
                  scoped
                    ? backHref.replace(/\/workflows$/, "/subscribers")
                    : undefined
                }
                workflowId={workflow.publicId}
                environment={environmentId}
                user={user}
              />
            )}
            <div className={runs ? "hidden" : "flex min-w-0 flex-col gap-5"}>
              {step && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-muted-foreground">
                  <button
                    className="text-left hover:text-foreground"
                    aria-label="Show workflow steps"
                    onClick={() => panel.showSettings(true)}
                  >
                    Step {workflow.steps.indexOf(step) + 1} of{" "}
                    {workflow.steps.length} · {isEmail ? "Email" : "Webhook"}
                  </button>
                  <span>{sendsAt(workflow, step)}</span>
                </div>
              )}
              {isEmail && (
                <ListPicker
                  user={user}
                  environment={environmentId}
                  disabled={disabled}
                  empty="No list requirement"
                  value={step.listId}
                  change={(listId) => editStep({ listId })}
                />
              )}
              {isNew && (
                <fieldset
                  disabled={disabled}
                  className="flex flex-wrap items-center justify-between gap-2"
                >
                  <StepDelay
                    first={step.stepOrder === 0}
                    key={step.publicId}
                    delay={step.delayMs}
                    onChange={(delayMs) => editStep({ delayMs })}
                  />
                  {isDraft && workflow.steps.length === 1 ? (
                    <button
                      type="button"
                      className="underline"
                      onClick={() => {
                        if (
                          (body || subject || step.url || previewText) &&
                          !window.confirm("Discard the current step content?")
                        )
                          return;
                        setNotice(null);
                        setWorkflow({
                          ...workflow,
                          steps: [
                            {
                              stepOrder: 0,
                              publicId: crypto.randomUUID(),
                              delayMs: step.delayMs,
                              type: isEmail ? "webhook" : "email",
                              body: "",
                            },
                          ],
                        });
                      }}
                    >
                      Switch to {isEmail ? "webhook" : "email"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="text-red-600 hover:underline"
                      onClick={() => discardStep(step.stepOrder)}
                    >
                      Remove step
                    </button>
                  )}
                </fieldset>
              )}
              {isEmail ? (
                <>
                  <fieldset disabled={disabled} className="min-w-0">
                    <WorkflowSubject
                      value={subject}
                      onChange={(value) => editStep({ subject: value })}
                    />
                    {layout === "default" && (
                      <label className="flex min-w-0 items-center gap-3 border-b py-3 focus-within:border-foreground/50">
                        <span className="w-24 shrink-0 text-muted-foreground">
                          Preview text
                        </span>
                        <input
                          name="previewText"
                          value={previewText}
                          maxLength={255}
                          onChange={(e) =>
                            editStep({ previewText: e.target.value })
                          }
                          className="w-full min-w-0 bg-transparent py-1 outline-none"
                          placeholder="Optional"
                        />
                      </label>
                    )}
                  </fieldset>
                  <div inert={disabled}>
                    <EmailComposer
                      key={step.publicId}
                      content={content}
                      user={user}
                      environment={environmentId}
                      readOnly={false}
                      onChange={(body) => editStep({ body })}
                      onError={showError}
                    />
                  </div>
                </>
              ) : step && isNew ? (
                <fieldset disabled={disabled} className="grid min-w-0 gap-4">
                  <label className="grid gap-2">
                    Webhook URL
                    <input
                      type="url"
                      value={step.url ?? ""}
                      onChange={(e) => editStep({ url: e.target.value })}
                      placeholder="https://"
                      className={input}
                    />
                  </label>
                  <label className="grid gap-2">
                    JSON payload
                    <textarea
                      rows={10}
                      value={body}
                      onChange={(e) => editStep({ body: e.target.value })}
                      className={input + " font-mono"}
                      placeholder='{"email":"{{ subscriber.email }}"}'
                    />
                  </label>
                </fieldset>
              ) : step ? (
                <section className="space-y-3">
                  <h2 className="font-semibold">Webhook</h2>
                  <p className="wrap-anywhere">{step.url}</p>
                  {step.body && (
                    <pre className="rounded-lg border p-4 wrap-anywhere whitespace-pre-wrap">
                      {step.body}
                    </pre>
                  )}
                </section>
              ) : (
                <p>No steps in this workflow.</p>
              )}
            </div>
          </div>
        </div>
        <EditorSettings label="Workflow settings" panel={panel}>
          <div className="space-y-5 text-xs">
            {!isDraft && (
              <Switch
                checked={workflow.status === "active"}
                disabled={disabled}
                onChange={(active) =>
                  setWorkflow((current) => ({
                    ...current,
                    status: active ? "active" : "paused",
                  }))
                }
                className="group flex w-full items-center justify-between gap-2 rounded font-medium focus-visible:outline-offset-4 disabled:opacity-60"
              >
                Active
                <span className="flex h-4 w-7 items-center rounded-full bg-muted-foreground/40 p-0.5 transition-colors group-data-checked:bg-foreground">
                  <span className="size-3 rounded-full bg-background shadow-sm transition-transform group-data-checked:translate-x-3" />
                </span>
              </Switch>
            )}
            {isDraft && (
              <label className="grid min-w-0 gap-2">
                Workflow key
                <input
                  disabled={disabled}
                  className={input}
                  placeholder="welcome-series"
                  maxLength={255}
                  value={workflow.key}
                  onChange={(e) => {
                    setNotice(null);
                    setWorkflow({ ...workflow, key: e.target.value });
                  }}
                />
              </label>
            )}
            {isDraft ? (
              <WorkflowEvents
                trigger
                conditions={workflow.triggers}
                environment={environmentId}
                user={user}
                disabled={disabled}
                onChange={(triggers) =>
                  setWorkflow((current) => ({ ...current, triggers }))
                }
              />
            ) : (
              <Events
                title="Trigger"
                events={workflow.triggers}
                fallback={"API · " + workflow.key}
              />
            )}
            <section>
              <h3 className="mb-2 font-medium">Steps</h3>
              <ol className="space-y-1">
                {workflow.steps.map((item, index) => {
                  const Icon = item.type === "email" ? TbMail : TbWebhook;
                  const selected = item.stepOrder === step?.stepOrder;
                  const title =
                    item.type === "email"
                      ? selected
                        ? subject
                        : item.subject
                      : "Webhook";
                  return (
                    <li key={item.publicId}>
                      <button
                        type="button"
                        disabled={disabled}
                        aria-current={selected ? "step" : undefined}
                        onClick={() => selectStep(item.stepOrder)}
                        title={title}
                        className={
                          "flex w-full items-start gap-2.5 rounded-md px-2.5 py-2.5 text-left " +
                          (selected ? "bg-border/60" : "hover:bg-border/30")
                        }
                      >
                        <Icon
                          size={15}
                          className="mt-0.5 shrink-0 text-muted-foreground"
                        />
                        <span className="flex min-w-0 flex-1 flex-col gap-1">
                          <span className="subject-tokens line-clamp-2 wrap-anywhere">
                            {index + 1}.{" "}
                            {title?.trim() ? (
                              <SubjectText value={title} />
                            ) : (
                              "Untitled email"
                            )}
                          </span>
                          <span className="text-muted-foreground">
                            {item.delayMs
                              ? "Wait " + duration(item.delayMs)
                              : "Immediately"}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ol>
              {workflow.steps.length < 50 && (
                <AddStep onAdd={addStep} disabled={disabled} />
              )}
            </section>
            <WorkflowEvents
              key={workflow.publicId}
              conditions={workflow.exitConditions}
              environment={environmentId}
              user={user}
              disabled={disabled}
              onChange={(exitConditions) =>
                setWorkflow((current) => ({ ...current, exitConditions }))
              }
            />
            {(isEmail || invalidReply) && (
              <fieldset
                disabled={disabled}
                className="grid min-w-0 gap-4 border-t pt-5"
              >
                <div className="space-y-1">
                  <h3 className="font-medium">Sender for all emails</h3>
                  {integrations.isError ? (
                    <button
                      type="button"
                      className="underline"
                      onClick={() => void integrations.refetch()}
                    >
                      Retry loading sender
                    </button>
                  ) : (
                    <p className="wrap-anywhere text-muted-foreground">
                      {sender?.fromEmail ??
                        (integrations.isPending
                          ? "Loading…"
                          : "No email provider connected")}
                    </p>
                  )}
                </div>
                <label className="grid gap-2">
                  From name
                  <input
                    className={input}
                    value={fromName}
                    onChange={(e) => setFromName(e.target.value)}
                    maxLength={255}
                    placeholder={sender?.fromName ?? "Provider default"}
                  />
                </label>
                <label className="grid gap-2">
                  Reply-to address
                  <input
                    className={input}
                    type="email"
                    aria-invalid={invalidReply}
                    value={replyTo}
                    onChange={(e) => setReplyTo(e.target.value)}
                    placeholder={
                      sender?.replyTo ?? sender?.fromEmail ?? "Provider default"
                    }
                  />
                </label>
                {invalidReply && (
                  <p className="text-red-600">
                    Enter a valid reply-to address.
                  </p>
                )}
              </fieldset>
            )}
          </div>
        </EditorSettings>
      </div>
    </>
  );
}

function Events({
  title,
  events,
  fallback,
}: {
  title: string;
  events: Workflow["triggers"];
  fallback: string;
}) {
  return (
    <section className="space-y-2">
      <h3 className="font-medium">{title}</h3>
      {events.length ? (
        events.map((event) => (
          <p
            key={event.source + ":" + event.event}
            className="wrap-anywhere text-muted-foreground"
          >
            {event.source} · {event.label || event.event}
            {!event.active && " (disconnected)"}
          </p>
        ))
      ) : (
        <p className="wrap-anywhere text-muted-foreground">{fallback}</p>
      )}
    </section>
  );
}
function sendsAt(workflow: Workflow, step: Step) {
  const ms = workflow.steps
    .filter((item) => item.stepOrder <= step.stepOrder)
    .reduce((total, item) => total + item.delayMs, 0);
  if (!ms) return "Immediately";
  return duration(ms) + " after trigger";
}

function duration(ms: number) {
  const duration = [
    [Math.floor(ms / 86_400_000), "d"],
    [Math.floor(ms / 3_600_000) % 24, "h"],
    [Math.floor(ms / 60_000) % 60, "m"],
    [Math.floor(ms / 1000) % 60, "s"],
    [ms % 1000, "ms"],
  ] as const;
  return duration
    .filter(([amount]) => amount > 0)
    .map(([amount, unit]) => amount + unit)
    .join(" ");
}
