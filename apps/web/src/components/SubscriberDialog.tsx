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

export type SubscriberAction =
  { kind: "add" } | { kind: "edit" | "delete"; subscriber: Subscriber };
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
  environment,
  onClose,
  onSaved,
}: {
  action: SubscriberAction;
  environment: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [closing, setClosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const subscriber = action.kind === "add" ? undefined : action.subscriber;
  const sidePanel = action.kind !== "delete";
  const title =
    action.kind === "add"
      ? "Add subscriber"
      : action.kind === "edit"
        ? "Edit subscriber"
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
    if (busy || closing) return;
    const form = new FormData(event.currentTarget);
    const request = { headers: { "x-environment-id": environment } };
    setError("");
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
          const value = String(form.get(key) ?? "").trim();
          if (value) create[key] = value;
          if (value !== (subscriber?.[key] ?? "")) update[key] = value || null;
        }
        if (action.kind === "add") {
          if (!create.email && !create.externalId) {
            setError("Enter an email address or an external ID.");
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
      setError(
        cause &&
          typeof cause === "object" &&
          "message" in cause &&
          typeof cause.message === "string"
          ? cause.message
          : "Couldn’t save this change. Please try again.",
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
          <h2 id="subscriber-dialog-title" className="text-sm font-semibold">
            {title}
          </h2>
          {sidePanel && (
            <button
              type="button"
              aria-label="Close subscriber panel"
              disabled={busy || closing}
              onClick={close}
              className="grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-border/60 hover:text-foreground"
            >
              <TbX size={12} aria-hidden="true" />
            </button>
          )}
        </div>
        {action.kind === "delete" ? (
          <p>
            Delete{" "}
            {action.subscriber.email ||
              action.subscriber.name ||
              action.subscriber.externalId ||
              action.subscriber.publicId}{" "}
            from this environment?
          </p>
        ) : (
          <fieldset disabled={busy || closing} className="grid gap-3">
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
        {error && (
          <p role="alert" className="text-red-600 dark:text-red-400">
            {error}
          </p>
        )}
        <div
          className={`flex justify-end gap-2 ${sidePanel ? "mt-auto border-t pt-4" : ""}`}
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
