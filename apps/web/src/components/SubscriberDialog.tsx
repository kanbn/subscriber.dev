import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { TbX } from "react-icons/tb";

import type {
  CreateSubscriberDto,
  ListSubscribersResponseDtoSubscribersItem as Subscriber,
  UpdateSubscriberDto,
} from "@subscriber.dev/api-client/hooks";
import {
  createSubscriber,
  deleteSubscriber,
  updateSubscriber,
} from "@subscriber.dev/api-client/hooks";

import { useErrorToast } from "~/components/Toast";
import { errorMessage } from "./errorMessage";
import { SubscriberActivity } from "./SubscriberActivity";

export type SubscriberAction =
  | { kind: "pending"; failed: boolean; retry: () => void }
  | { kind: "add" }
  | { kind: "edit" | "delete"; subscriber: Subscriber };
const fields = [
  ["email", "Email"],
  ["name", "Display name"],
  ["firstName", "First name"],
  ["lastName", "Last name"],
  ["phone", "Phone"],
  ["externalId", "External ID"],
] as const;

export function SubscriberDialog({
  action,
  activity,
  subscribersHref,
  user,
  environment,
  onClose,
  onSaved,
}: {
  action: SubscriberAction;
  activity: boolean;
  subscribersHref: string;
  user: string;
  environment: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [closing, setClosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const showError = useErrorToast();
  const subscriber = "subscriber" in action ? action.subscriber : undefined;
  const sidePanel = action.kind !== "delete";
  const title =
    action.kind === "pending"
      ? "Subscriber"
      : action.kind === "add"
        ? "Add subscriber"
        : action.kind === "edit"
          ? (action.subscriber.name?.trim() ?? "Subscriber")
          : "Delete subscriber";
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  function close() {
    if (closing) return;
    const panel = dialog.current;
    if (
      !sidePanel ||
      !panel ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      onClose();
      return;
    }
    setClosing(true);
    const exit = panel.animate(
      [
        { transform: getComputedStyle(panel).transform },
        { transform: "translateX(100%)" },
      ],
      { duration: 180, easing: "ease-in", fill: "forwards" },
    );
    exit.onfinish = onClose;
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || closing || activity || action.kind === "pending") return;
    const form = new FormData(event.currentTarget);
    const request = { headers: { "x-environment-id": environment } };
    setBusy(true);
    try {
      if (action.kind === "delete") {
        await deleteSubscriber(
          encodeURIComponent(action.subscriber.publicId),
          request,
        );
      } else {
        const create: CreateSubscriberDto = {};
        const update: UpdateSubscriberDto = {};
        for (const [key] of fields) {
          const raw = form.get(key);
          const value = typeof raw === "string" ? raw.trim() : "";
          if (value) create[key] = value;
          if (value !== (subscriber?.[key] ?? "")) update[key] = value || null;
        }
        if (action.kind === "add") {
          if (!create.email && !create.externalId) {
            showError("Enter an email address or an external ID.");
            return;
          }
          await createSubscriber(create, request);
        } else if (Object.keys(update).length) {
          await updateSubscriber(
            encodeURIComponent(action.subscriber.publicId),
            update,
            request,
          );
        }
      }
      await onSaved();
      close();
    } catch (cause) {
      showError(
        errorMessage(cause, "Couldn’t save this change. Please try again."),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      aria-labelledby="subscriber-dialog-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) close();
      }}
      className={`fixed overflow-auto bg-background p-5 text-foreground shadow-lg backdrop:bg-black/40 ${sidePanel ? "inset-y-0 right-0 left-auto m-0 h-dvh max-h-none w-full max-w-none border-l motion-safe:open:animate-[subscriber-panel-in_220ms_ease-out] sm:w-[26rem]" : "inset-0 m-auto max-h-[90dvh] w-[min(26rem,92vw)] rounded-lg border"}`}
    >
      <form
        onSubmit={submit}
        className={
          sidePanel
            ? "flex min-h-full flex-col gap-4 text-xs"
            : "space-y-4 text-xs"
        }
      >
        <div className="flex items-center justify-between gap-3">
          <h2
            id="subscriber-dialog-title"
            className="min-w-0 text-sm font-semibold wrap-anywhere"
          >
            {title}
          </h2>
          {sidePanel && (
            <button
              type="button"
              aria-label="Close subscriber panel"
              disabled={busy || closing}
              onClick={close}
              className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-border/60 hover:text-foreground"
            >
              <TbX size={12} aria-hidden="true" />
            </button>
          )}
        </div>
        {action.kind === "edit" && (
          <>
            <p className="-mt-3 wrap-anywhere text-muted-foreground">
              {action.subscriber.email ??
                action.subscriber.externalId ??
                action.subscriber.publicId}
            </p>
            <nav aria-label="Subscriber views" className="flex gap-5 border-b">
              {["Details", "Activity"].map((label) => {
                const active = activity === (label === "Activity");
                return (
                  <Link
                    key={label}
                    href={
                      subscribersHref +
                      "/" +
                      encodeURIComponent(action.subscriber.publicId) +
                      (label === "Activity" ? "/activity" : "")
                    }
                    replace
                    scroll={false}
                    aria-disabled={busy || closing}
                    aria-current={active ? "page" : undefined}
                    onNavigate={(event) => {
                      if (busy || closing || active) event.preventDefault();
                    }}
                    className={`-mb-px border-b-2 pb-2 ${active ? "border-current font-medium" : "border-transparent text-muted-foreground hover:text-foreground"}`}
                  >
                    {label}
                  </Link>
                );
              })}
            </nav>
            {activity && (
              <SubscriberActivity
                environmentHref={subscribersHref.slice(
                  0,
                  -"/subscribers".length,
                )}
                user={user}
                environment={environment}
                subscriberId={action.subscriber.publicId}
              />
            )}
          </>
        )}
        {action.kind === "pending" ? (
          action.failed ? (
            <p role="alert">
              Couldn’t load this subscriber.{" "}
              <button
                type="button"
                className="underline"
                onClick={action.retry}
              >
                Retry
              </button>
            </p>
          ) : (
            <div
              role="status"
              aria-label="Loading subscriber"
              className="grid gap-4 motion-safe:animate-pulse"
            >
              {fields.map(([key]) => (
                <div key={key} className="h-9 rounded-md bg-border" />
              ))}
            </div>
          )
        ) : action.kind === "delete" ? (
          <p>
            Delete{" "}
            {[
              action.subscriber.email,
              action.subscriber.name,
              action.subscriber.externalId,
            ].find(Boolean) ?? action.subscriber.publicId}{" "}
            from this environment?
          </p>
        ) : (
          <fieldset
            disabled={busy || closing || activity}
            className={activity ? "hidden" : "grid gap-3"}
          >
            {fields.map(([key, label]) => (
              <label key={key} className="grid gap-1">
                {label}
                <input
                  autoFocus={key === "email"}
                  name={key}
                  type={
                    key === "email" ? "email" : key === "phone" ? "tel" : "text"
                  }
                  defaultValue={subscriber?.[key] ?? ""}
                  className="rounded-md border bg-background px-3 py-2"
                />
              </label>
            ))}
          </fieldset>
        )}
        <div
          className={`${activity || action.kind === "pending" ? "hidden" : "flex"} justify-end gap-2 ${sidePanel ? "mt-auto border-t pt-4" : ""}`}
        >
          <button
            type="button"
            disabled={busy || closing}
            onClick={close}
            className="rounded-md border px-3 py-2"
          >
            Cancel
          </button>
          <button
            disabled={busy || closing}
            className={`rounded-md px-3 py-2 disabled:opacity-50 ${action.kind === "delete" ? "bg-red-700 text-white" : "bg-foreground text-background"}`}
          >
            {busy ? "Saving…" : action.kind === "edit" ? "Save changes" : title}
          </button>
        </div>
      </form>
    </dialog>
  );
}
