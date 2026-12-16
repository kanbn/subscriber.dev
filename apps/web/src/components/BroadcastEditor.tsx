import Link from "next/link";
import { useRouter } from "next/router";
import {
  Dialog,
  DialogBackdrop,
  DialogPanel,
  DialogTitle,
  Switch,
} from "@headlessui/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { TbArrowLeft, TbLayoutSidebarRight, TbX } from "react-icons/tb";
import { z } from "zod";

import type {
  AudienceCondition,
  CreateBroadcastDto,
  EmailContentDto,
} from "@subscriber.dev/api-client/hooks";
import {
  createBroadcast,
  getBroadcast,
  previewBroadcast,
  sendBroadcast,
  updateBroadcast,
  useGetBroadcast,
  useListIntegrations,
} from "@subscriber.dev/api-client/hooks";
import { hasEmailBody } from "@subscriber.dev/shared/utils";

import { BroadcastAudience, incompleteAudience } from "./BroadcastAudience";
import {
  BroadcastDelivery,
  isDelivering,
  TestEmailDialog,
} from "./BroadcastDelivery";
import { BroadcastMessage } from "./BroadcastMessage";
import { BroadcastRecipients } from "./BroadcastRecipients";
import {
  ConfirmBroadcast,
  DeliveryWindow,
  LastSaved,
  PlanNotice,
} from "./BroadcastSend";
import { isFullHtmlDocument } from "./editor/html";
import { monoStack } from "./Marketing";

const emailAddress = z.email();
const fieldClass = "w-full rounded-md border bg-background px-3 py-2";
const buttonClass = "rounded-md border px-3 py-2 disabled:opacity-50";
const primaryClass =
  "rounded-md bg-foreground px-3 py-2 text-background disabled:opacity-50";

export function BroadcastSkeleton() {
  return (
    <div
      role="status"
      aria-label="Loading broadcast"
      className="space-y-5 motion-safe:animate-pulse"
    >
      <div className="h-8 w-48 rounded bg-border" />
      <div className="h-20 rounded bg-border" />
      <div className="h-20 rounded bg-border" />
      <div className="h-80 rounded bg-border" />
    </div>
  );
}

interface EditorProps {
  id: string;
  email: string;
  environment: string;
  user: string;
  href: string;
  onDirtyChange: (dirty: boolean) => void;
}

// Keep the editing session mounted as the first save replaces /new with its permanent URL.
export function BroadcastEditor(props: EditorProps) {
  const [createdId, setCreatedId] = useState<string>();
  return (
    <Editor
      key={props.id === createdId ? "new" : props.id}
      {...props}
      onCreated={setCreatedId}
    />
  );
}

function Editor({
  id,
  email,
  environment,
  user,
  href,
  onDirtyChange,
  onCreated,
}: EditorProps & { onCreated: (id: string) => void }) {
  const router = useRouter();
  const cache = useQueryClient();
  const [rendered, setRendered] = useState(false);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [failedRevision, setFailedRevision] = useState<number>();
  const [revision, setRevision] = useState(0);
  const [savedRevision, setSavedRevision] = useState(0);
  const dirty = revision !== savedRevision;
  const saveFailed = failedRevision === revision;
  const savedId = useRef(id === "new" ? undefined : id);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  function changed() {
    setRevision((value) => value + 1);
  }
  const [error, setError] = useState("");
  const [audienceOverride, setAudience] = useState<AudienceCondition>();
  const [layout, setLayout] = useState<"default" | "none">();
  const [windowOverride, setWindowOverride] = useState<number | null>();
  const [conflict, setConflict] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [wide, setWide] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const creation = useRef<{
    payload: CreateBroadcastDto;
    revision: number;
  } | null>(null);
  useEffect(() => {
    const media = window.matchMedia("(min-width: 1100px)");
    function resize() {
      setWide(media.matches);
      setDrawer(false);
    }
    resize();
    media.addEventListener("change", resize);
    return () => media.removeEventListener("change", resize);
  }, []);
  const settingsOpen = wide ? !collapsed : drawer;
  function showSettings(value: boolean) {
    if (wide) setCollapsed(!value);
    else setDrawer(value);
  }
  const [testing, setTesting] = useState(false);
  const [sentTo, setSentTo] = useState("");
  const [fromName, setFromName] = useState<string>();
  const [replyTo, setReplyTo] = useState<string>();
  const [body, setBody] = useState<string>();
  const [subject, setSubject] = useState<string>();
  const [previewText, setPreviewText] = useState<string>();
  const creating = id === "new";
  const request = { headers: { "x-environment-id": environment } };
  const scope = ["dashboard", user, environment];
  const detail = useGetBroadcast(encodeURIComponent(id), {
    request,
    query: {
      enabled: !creating,
      queryKey: [...scope, "broadcast", id],
      gcTime: 0,
      retry: false,
      staleTime: Infinity,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      refetchInterval: ({ state }) =>
        state.data?.status === 200 && isDelivering(state.data.data.status)
          ? 5000
          : false,
    },
  });
  const broadcast = detail.data?.status === 200 ? detail.data.data : undefined;
  const hours =
    windowOverride === undefined
      ? (broadcast?.sendOverHours ?? null)
      : windowOverride;
  const integrations = useListIntegrations({
    request,
    query: {
      queryKey: [...scope, "integrations"],
      staleTime: 30000,
      retry: false,
      enabled: creating || broadcast?.status === "draft",
    },
  });
  const sender =
    integrations.data?.status === 200
      ? integrations.data.data.integrations
          .filter((item) => typeof item.fromEmail === "string")
          .sort((a, b) => a.priority - b.priority)[0]
      : undefined;
  const senderEmail =
    typeof sender?.fromEmail === "string" ? sender.fromEmail : "";
  const defaultName =
    typeof sender?.fromName === "string" ? sender.fromName : "";
  const defaultReply =
    typeof sender?.replyTo === "string" ? sender.replyTo : senderEmail;
  const nameValue = fromName ?? broadcast?.fromName ?? "";
  const replyValue = replyTo ?? broadcast?.replyTo ?? "";
  const invalidReply =
    !!replyValue.trim() && !emailAddress.safeParse(replyValue.trim()).success;
  const audience: AudienceCondition = audienceOverride ??
    broadcast?.audience ?? { type: "optedIn" };
  const message = body ?? broadcast?.body ?? "";
  const effectiveLayout = isFullHtmlDocument(message)
    ? "none"
    : (layout ?? broadcast?.layout ?? "default");
  const content: EmailContentDto = {
    subject: subject ?? broadcast?.subject ?? "",
    body: message,
    layout: effectiveLayout,
    previewText:
      (previewText ?? broadcast?.previewText ?? "").trim() || undefined,
    fromName: nameValue.trim() || undefined,
    replyTo: replyValue.trim() || undefined,
  };
  const draftName = name ?? broadcast?.name ?? "";
  const locked = !!broadcast && broadcast.status !== "draft";
  const reviewing =
    broadcast?.status === "draft" && router.query.review === "1";
  const preview = useQuery({
    queryKey: [...scope, "broadcast-preview", id, broadcast?.revision],
    refetchOnWindowFocus: !confirming,
    refetchOnReconnect: !confirming,
    enabled: reviewing,
    gcTime: 0,
    retry: false,
    queryFn: async () => {
      const result = await previewBroadcast(encodeURIComponent(id), request);
      if (result.status !== 200) throw new Error("Couldn’t count recipients.");
      return result.data;
    },
  });
  useEffect(() => {
    onDirtyChange(dirty);
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    if (!dirty) return;
    window.addEventListener("beforeunload", warn);
    const url = window.location.href;
    const state: unknown = window.history.state;
    const navigation = "navigation" in window ? window.navigation : undefined;
    const index = navigation?.currentEntry?.index;
    router.beforePopState(() => {
      if (window.location.href === url) return false;
      if (window.confirm("Discard unsaved email changes?")) return true;
      // popstate fires after the browser has moved to the destination entry.
      const current = navigation?.currentEntry?.index;
      if (index != null && current != null && current !== index)
        window.history.go(index - current);
      else window.history.pushState(state, "", url);
      return false;
    });
    return () => {
      onDirtyChange(false);
      router.beforePopState(() => true);
      window.removeEventListener("beforeunload", warn);
    };
  }, [dirty, onDirtyChange, router, id]);
  const back = (
    <Link
      href={href}
      onNavigate={(event) => {
        if (dirty && !window.confirm("Discard unsaved email changes?"))
          event.preventDefault();
      }}
      className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
    >
      <TbArrowLeft size={14} />
      Broadcasts
    </Link>
  );
  const readOnly = locked || reviewing;
  const stale =
    conflict ||
    (reviewing && preview.data && preview.data.revision !== broadcast.revision);
  const incomplete = incompleteAudience(audience);
  const invalidate = () =>
    cache.invalidateQueries({ queryKey: [...scope, "recent-broadcasts"] });
  async function persist(review: boolean) {
    setSaving(true);
    setFailedRevision(undefined);
    if (review) setBusy(true);
    const existing = savedId.current;
    const draft = {
      name: draftName.trim() || "Untitled broadcast",
      subject: content.subject.trim(),
      body: content.body,
      layout: content.layout,
      sendOverHours: hours,
      audience,
    };
    let creatingDraft = !existing;
    try {
      const update = (publicId: string, expectedRevision: number) =>
        updateBroadcast(
          encodeURIComponent(publicId),
          {
            ...draft,
            expectedRevision,
            previewText: content.previewText ?? null,
            fromName: content.fromName ?? null,
            replyTo: content.replyTo ?? null,
          },
          request,
        );
      let result;
      if (existing) {
        if (!broadcast) throw new Error("Draft is still loading.");
        result = await update(existing, broadcast.revision);
      } else {
        // Replay the exact original POST after a lost response, then apply edits
        // made since that attempt using the returned revision.
        creation.current ??= {
          revision,
          payload: {
            ...draft,
            previewText: content.previewText,
            fromName: content.fromName,
            replyTo: content.replyTo,
            idempotencyKey: crypto.randomUUID(),
          },
        };
        const attempt = creation.current;
        const created = await createBroadcast(attempt.payload, request);
        if (created.status !== 201)
          throw new Error("Couldn’t create the draft.");
        creatingDraft = false;
        result =
          attempt.revision === revision
            ? created
            : await update(created.data.publicId, created.data.revision);
      }
      if (result.status !== 200 && result.status !== 201)
        throw new Error("Couldn’t save the draft.");

      const publicId = result.data.publicId;
      savedId.current = publicId;
      void invalidate();
      if (!mounted.current) return;
      setSavedRevision(revision);
      cache.setQueryData([...scope, "broadcast", publicId], {
        ...result,
        status: 200,
      });
      if (!existing) onCreated(publicId);
      if (review) setRendered(false);
      if (!existing || review) {
        await router.replace(
          href +
            "/" +
            encodeURIComponent(publicId) +
            (review ? "?review=1" : ""),
          undefined,
          { shallow: true, scroll: false },
        );
      }
    } catch (cause) {
      if (
        creatingDraft &&
        cause &&
        typeof cause === "object" &&
        "statusCode" in cause &&
        cause.statusCode === 400
      )
        creation.current = null;
      if (
        cause &&
        typeof cause === "object" &&
        "statusCode" in cause &&
        (cause.statusCode === 409 || cause.statusCode === 404)
      ) {
        setConflict(true);
      } else setFailedRevision(revision);
    } finally {
      setSaving(false);
      if (review) setBusy(false);
    }
  }
  const autosave = useEffectEvent(() => {
    void persist(false);
  });
  useEffect(() => {
    if (
      !dirty ||
      invalidReply ||
      conflict ||
      readOnly ||
      incomplete ||
      saving ||
      saveFailed ||
      busy
    )
      return;
    const timer = window.setTimeout(autosave, 850);
    return () => window.clearTimeout(timer);
  }, [
    dirty,
    invalidReply,
    conflict,
    readOnly,
    incomplete,
    saving,
    saveFailed,
    busy,
    revision,
  ]);
  if (!creating && !broadcast) {
    if (detail.isError)
      return (
        <div className="space-y-6">
          {back}
          <p role="alert">
            Couldn’t load broadcast.{" "}
            <button className="underline" onClick={() => void detail.refetch()}>
              Retry
            </button>
          </p>
        </div>
      );
    return <BroadcastSkeleton />;
  }
  const title = reviewing
    ? "Review broadcast"
    : locked
      ? "Delivery report"
      : creating
        ? "New broadcast"
        : "Edit broadcast";
  async function run(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await task();
    } catch (cause) {
      setError(
        cause &&
          typeof cause === "object" &&
          "message" in cause &&
          typeof cause.message === "string"
          ? cause.message
          : "Couldn’t complete this action. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  function reviewDraft() {
    if (readOnly || saving || busy || conflict) return;
    if (!content.subject.trim() || !hasEmailBody(content.body)) {
      setError("Enter a subject and message.");
      return;
    }
    if (incomplete || invalidReply || !draftName.trim()) {
      showSettings(true);
      setError(
        incomplete
          ? "Complete the audience filters."
          : invalidReply
            ? "Enter a valid reply-to address."
            : "Enter a broadcast name.",
      );
      return;
    }
    setError("");
    if (!creating && !dirty) {
      setRendered(false);
      void router.replace(
        href + "/" + encodeURIComponent(id) + "?review=1",
        undefined,
        { shallow: true, scroll: false },
      );
      return;
    }
    void persist(true);
  }
  const overAllowance =
    preview.data?.remainingSends != null &&
    preview.data.matchedCount > preview.data.remainingSends;
  const canSend =
    !uncertain &&
    !overAllowance &&
    reviewing &&
    !!broadcast.subject?.trim() &&
    hasEmailBody(broadcast.body) &&
    !!senderEmail &&
    !integrations.isError &&
    rendered &&
    !stale &&
    !!preview.data?.matchedCount &&
    preview.data.planChange?.action !== "upgrade" &&
    !preview.isFetching &&
    !preview.isError;
  function openTest() {
    setError("");
    setSentTo("");
    if (!content.subject.trim() || !hasEmailBody(content.body)) {
      setError("Enter a subject and message before sending a test.");
      return;
    }
    if (invalidReply) {
      showSettings(true);
      setError("Enter a valid reply-to address.");
      return;
    }
    if (!senderEmail) {
      setError("Connect an email provider before sending a test.");
      return;
    }
    setTesting(true);
  }
  async function checkSendStatus() {
    const result = await getBroadcast(encodeURIComponent(id), request);
    if (result.status !== 200)
      throw new Error("Couldn’t check delivery status.");
    if (!mounted.current) return;
    setUncertain(false);
    if (result.data.status === "draft") {
      if (result.data.revision !== broadcast?.revision) setConflict(true);
      else await preview.refetch();
      return false;
    }
    cache.setQueryData([...scope, "broadcast", id], result);
    void invalidate();
    await router.replace(href + "/" + encodeURIComponent(id), undefined, {
      shallow: true,
      scroll: false,
    });
    return true;
  }
  function send() {
    const snapshot = preview.data;
    if (!canSend || !snapshot || !confirming) return;
    void run(async () => {
      try {
        const result = await sendBroadcast(
          encodeURIComponent(id),
          {
            expectedRevision: snapshot.revision,
            expectedMatchedCount: snapshot.matchedCount,
            expectedPlanChange: snapshot.planChange,
            allowOverPlan: snapshot.planChange?.action === "confirm",
          },
          request,
        );
        if (result.status !== 200) throw new Error("Couldn’t send broadcast.");
        void invalidate();
        if (!mounted.current) return;
        cache.setQueryData([...scope, "broadcast", id], result);
        await router.replace(href + "/" + encodeURIComponent(id), undefined, {
          shallow: true,
          scroll: false,
        });
      } catch (cause) {
        if (!mounted.current) return;
        setUncertain(true);
        if (await checkSendStatus()) return;
        throw cause;
      } finally {
        setConfirming(false);
      }
    });
  }
  const settings = (
    <fieldset disabled={busy} className="flex min-w-0 flex-col gap-5 text-xs">
      <div className="grid min-w-0 gap-4">
        <label className="grid gap-2">
          Broadcast name
          <input
            name="name"
            onChange={(event) => {
              setError("");
              setName(event.target.value);
              changed();
            }}
            required
            maxLength={255}
            readOnly={readOnly}
            value={draftName}
            placeholder="Monthly newsletter"
            className={fieldClass}
          />
        </label>
        <BroadcastAudience
          user={user}
          environment={environment}
          value={audience}
          original={broadcast?.audience}
          readOnly={readOnly}
          onChange={(value) => {
            setError("");
            setAudience(value);
            changed();
          }}
        />
      </div>
      {(!locked || nameValue || replyValue) && (
        <section
          aria-label="Sender"
          className="grid min-w-0 gap-4 border-y py-5"
        >
          {!locked && (
            <div className="flex items-baseline justify-between gap-3">
              <span>From</span>
              {integrations.isError ? (
                <button
                  type="button"
                  className="underline"
                  onClick={() => void integrations.refetch()}
                >
                  Retry loading sender
                </button>
              ) : (
                <span className="min-w-0 text-right wrap-anywhere text-muted-foreground">
                  {senderEmail ||
                    (integrations.isPending
                      ? "Loading…"
                      : "No email provider connected")}
                </span>
              )}
            </div>
          )}
          <label className="grid min-w-0 gap-2">
            From name
            <input
              className={fieldClass}
              maxLength={255}
              readOnly={readOnly}
              value={nameValue}
              onChange={(e) => {
                changed();
                setFromName(e.target.value);
              }}
              placeholder={defaultName || "Provider default"}
            />
          </label>
          <label className="grid min-w-0 gap-2">
            Reply-to address
            <input
              type="email"
              name="replyTo"
              aria-label="Reply-to address"
              aria-describedby={invalidReply ? "reply-error" : undefined}
              className={fieldClass}
              readOnly={readOnly}
              value={replyValue}
              aria-invalid={invalidReply}
              onChange={(e) => {
                changed();
                setReplyTo(e.target.value);
              }}
              placeholder={defaultReply || "Provider default"}
            />
            {invalidReply && (
              <span id="reply-error" className="text-red-600">
                Enter a valid reply-to address.
              </span>
            )}
          </label>
        </section>
      )}
      <div className="grid gap-4">
        <DeliveryWindow
          hours={hours}
          readOnly={readOnly}
          onChange={(value) => {
            setError("");
            setWindowOverride(value);
            changed();
          }}
        />
        <Switch
          checked={content.layout !== "none"}
          disabled={readOnly || isFullHtmlDocument(content.body)}
          onChange={(enabled) => {
            setLayout(enabled ? "default" : "none");
            changed();
          }}
          title={
            isFullHtmlDocument(content.body)
              ? "Full HTML documents use their own layout"
              : undefined
          }
          className="group flex items-center justify-between gap-2 rounded focus-visible:outline-offset-4 disabled:opacity-60"
        >
          Default layout
          <span className="flex h-4 w-7 items-center rounded-full bg-muted-foreground/40 p-0.5 transition-colors group-data-checked:bg-foreground">
            <span className="size-3 rounded-full bg-background shadow-sm transition-transform group-data-checked:translate-x-3" />
          </span>
        </Switch>
      </div>
    </fieldset>
  );
  return (
    <div className="flex min-h-full min-w-0 flex-col text-xs">
      {confirming && preview.data && canSend && (
        <ConfirmBroadcast
          preview={preview.data}
          subject={broadcast.subject ?? ""}
          sender={[nameValue || defaultName, senderEmail]
            .filter(Boolean)
            .join(" · ")}
          hours={hours}
          busy={busy}
          onClose={() => setConfirming(false)}
          onSend={send}
        />
      )}
      {testing && (
        <TestEmailDialog
          email={email}
          content={content}
          environment={environment}
          onClose={() => setTesting(false)}
          onSent={(address) => {
            setTesting(false);
            setSentTo(address);
          }}
        />
      )}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-4 md:px-6">
        <div className="flex flex-wrap items-center gap-4 max-sm:w-full max-sm:justify-between">
          {back}{" "}
          {!readOnly && (
            <span role="status" className="text-muted-foreground">
              {conflict ? (
                "Save paused"
              ) : saving ? (
                "Saving…"
              ) : invalidReply ? (
                "Check reply-to address"
              ) : incomplete ? (
                "Complete filters to save"
              ) : saveFailed ? (
                <span className="text-red-600">
                  Couldn’t save.{" "}
                  <button
                    type="button"
                    className="underline"
                    onClick={() => void persist(false)}
                  >
                    Retry
                  </button>
                </span>
              ) : dirty ? (
                "Unsaved changes"
              ) : creating ? (
                ""
              ) : (
                broadcast && <LastSaved at={broadcast.updatedAt} />
              )}
            </span>
          )}
          <h1 className={readOnly ? "text-sm font-semibold" : "sr-only"}>
            {title}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2 max-sm:w-full max-sm:justify-between">
          {!locked && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className={buttonClass}
                disabled={busy || integrations.isPending}
                onClick={openTest}
              >
                Send test
              </button>
              {!readOnly && (
                <button
                  type="button"
                  disabled={busy || saving || conflict}
                  onClick={reviewDraft}
                  className={primaryClass}
                >
                  Review and send
                </button>
              )}
              {reviewing && (
                <>
                  <button
                    type="button"
                    className={buttonClass}
                    disabled={busy || uncertain}
                    onClick={() => {
                      setError("");
                      void router.replace(href + "/" + encodeURIComponent(id));
                    }}
                  >
                    Back to edit
                  </button>
                  <button
                    type="button"
                    className={primaryClass}
                    disabled={busy || !canSend}
                    onClick={() => {
                      setError("");
                      setConfirming(true);
                    }}
                  >
                    {busy ? "Sending…" : "Send broadcast"}
                  </button>
                </>
              )}
            </div>
          )}
          {locked && (
            <span className="rounded-md border px-2 py-1 capitalize">
              {broadcast.status}
            </span>
          )}
          <button
            type="button"
            className="flex items-center gap-2 rounded-md border p-2 text-muted-foreground hover:text-foreground aria-expanded:bg-border/40"
            aria-label="Broadcast settings"
            title={settingsOpen ? "Hide settings" : "Show settings"}
            aria-expanded={settingsOpen}
            onClick={() => showSettings(!settingsOpen)}
          >
            <TbLayoutSidebarRight size={16} aria-hidden="true" />
            {!wide && <span className="max-[375px]:sr-only">Settings</span>}
          </button>
        </div>
      </header>
      <div className="flex min-w-0 flex-1 items-stretch">
        <div className="min-w-0 flex-1 px-5 py-6 md:px-6 lg:px-8">
          <div className="mx-auto flex max-w-[960px] flex-col gap-5">
            {stale && (
              <p role="alert" className="rounded-md border p-3">
                This broadcast changed elsewhere.{" "}
                {dirty && "Copy any unsaved edits before reloading. "}{" "}
                <button
                  type="button"
                  className="underline"
                  onClick={() => router.reload()}
                >
                  Reload broadcast
                </button>
              </p>
            )}
            {sentTo && <p role="status">Test email sent to {sentTo}.</p>}
            {error && (
              <p role="alert" className="text-red-600 dark:text-red-400">
                {error}
              </p>
            )}
            {reviewing && (
              <div
                role="status"
                className="rounded-lg border bg-background p-4"
              >
                {uncertain ? (
                  <>
                    Couldn’t confirm whether sending started.{" "}
                    <button
                      type="button"
                      className="underline"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          await checkSendStatus();
                        })
                      }
                    >
                      Check status
                    </button>
                  </>
                ) : preview.isError ? (
                  <>
                    Couldn’t count recipients.{" "}
                    <button
                      type="button"
                      className="underline"
                      onClick={() => void preview.refetch()}
                    >
                      Retry
                    </button>
                  </>
                ) : preview.isFetching ? (
                  "Counting recipients…"
                ) : (
                  <>
                    <strong>
                      <BroadcastRecipients
                        count={preview.data?.matchedCount ?? 0}
                        audience={audience}
                        environment={environment}
                        user={user}
                      />{" "}
                      right now.
                    </strong>{" "}
                    Sending locks this broadcast permanently.
                    {overAllowance && (
                      <p className="mt-2 text-red-600 dark:text-red-400">
                        Remaining sends this month:{" "}
                        {preview.data?.remainingSends?.toLocaleString("en-US")}.
                        Reduce the audience or upgrade before sending.
                      </p>
                    )}
                    {preview.data?.planChange && (
                      <PlanNotice change={preview.data.planChange} />
                    )}
                  </>
                )}
              </div>
            )}
            {locked && (
              <BroadcastDelivery
                broadcast={broadcast}
                environment={environment}
                refresh={async () => {
                  await Promise.all([detail.refetch(), invalidate()]);
                }}
              />
            )}
            {reviewing &&
              !integrations.isPending &&
              !integrations.isError &&
              !senderEmail && (
                <p role="alert">
                  Connect an email provider before sending this broadcast.
                </p>
              )}
            <fieldset className="min-w-0" disabled={busy}>
              {" "}
              <label className="flex min-w-0 items-center gap-3 border-b py-3 focus-within:border-foreground/50">
                <span className="w-24 shrink-0 text-muted-foreground">
                  Subject
                </span>
                <input
                  name="subject"
                  placeholder="Add a subject"
                  readOnly={readOnly}
                  required
                  maxLength={500}
                  value={content.subject}
                  onChange={(event) => {
                    changed();
                    setSubject(event.target.value);
                  }}
                  className="w-full min-w-0 bg-transparent py-1 outline-none"
                />
              </label>
              {content.layout === "default" && (
                <label className="flex min-w-0 items-center gap-3 border-b py-3 focus-within:border-foreground/50">
                  <span className="w-24 shrink-0 text-muted-foreground">
                    Preview text
                  </span>
                  <input
                    name="previewText"
                    readOnly={readOnly}
                    maxLength={255}
                    value={previewText ?? broadcast?.previewText ?? ""}
                    onChange={(event) => {
                      changed();
                      setPreviewText(event.target.value);
                    }}
                    placeholder={readOnly ? "—" : "Optional"}
                    className="w-full min-w-0 bg-transparent py-1 outline-none"
                  />
                </label>
              )}
            </fieldset>{" "}
            <div inert={busy}>
              <BroadcastMessage
                key={readOnly ? "view" : "edit"}
                content={content}
                user={user}
                environment={environment}
                readOnly={readOnly}
                onChange={(value) => {
                  setBody(value);
                  changed();
                }}
                onRendered={reviewing ? setRendered : undefined}
                onError={setError}
              />
            </div>
          </div>
        </div>
        {wide && !collapsed && (
          <aside
            aria-label="Broadcast settings"
            className="w-80 shrink-0 border-l px-5"
          >
            <div className="sticky top-0 max-h-[calc(100dvh-2rem)] space-y-5 overflow-y-auto py-6">
              <h2 className="text-sm font-semibold">Settings</h2>
              {settings}
            </div>
          </aside>
        )}
      </div>
      {!wide && (
        <Dialog open={drawer} onClose={setDrawer} className="relative z-40">
          <DialogBackdrop
            transition
            className="fixed inset-0 bg-black/40 transition-opacity duration-200 data-closed:opacity-0 motion-reduce:transition-none"
          />
          <DialogPanel
            transition
            style={{ fontFamily: monoStack }}
            className="fixed inset-y-0 right-0 h-dvh w-full max-w-sm space-y-5 overflow-y-auto border-l bg-background p-5 text-foreground shadow-lg transition-transform duration-[220ms] ease-out data-closed:translate-x-full data-leave:duration-[180ms] data-leave:ease-in motion-reduce:transition-none"
          >
            <div className="flex items-center justify-between">
              <DialogTitle className="text-sm font-semibold">
                Broadcast settings
              </DialogTitle>
              <button
                type="button"
                aria-label="Close settings"
                onClick={() => setDrawer(false)}
                className="grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-border/60 hover:text-foreground"
              >
                <TbX size={12} />
              </button>
            </div>
            {error && (
              <p role="alert" className="text-xs text-red-600">
                {error}
              </p>
            )}
            {settings}
          </DialogPanel>
        </Dialog>
      )}
    </div>
  );
}
