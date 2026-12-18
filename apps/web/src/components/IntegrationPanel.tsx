import { useEffect, useRef, useState } from "react";
import { TbX } from "react-icons/tb";

import {
  deleteIntegration,
  getIntegration,
  setPrimaryIntegration,
  upsertIntegration,
} from "@subscriber.dev/api-client/hooks";

import type { Field, Integration, Provider } from "./integrationFields";
import { useUnsavedChanges } from "~/hooks/useUnsavedChanges";
import { errorMessage } from "./errorMessage";
import { configuration, fields, names, sender } from "./integrationFields";
import { listCreateClass } from "./ListSearchHeader";
import { DOCS_URL } from "./Marketing";

const button =
  "rounded-md border px-3 py-2 hover:bg-foreground/5 disabled:opacity-50";
const input =
  "w-full min-w-0 rounded-md border bg-background px-3 py-2 text-xs placeholder:text-muted-foreground focus:border-foreground/50 focus:outline-none focus:ring-2 focus:ring-foreground/10";

function Setting({ field, item }: { field: Field; item?: Integration }) {
  const { name, label, kind, optional, placeholder } = field;
  const saved = item?.[name];
  if (kind === "checkbox")
    return (
      <label className="flex items-center gap-2">
        <input name={name} type="checkbox" defaultChecked={saved !== false} />
        {label}
      </label>
    );
  const secret = kind === "password";
  const keep = secret && !!item;
  return (
    <label className="grid gap-1.5">
      <span>
        {label}
        {optional && <span className="text-muted-foreground"> (optional)</span>}
      </span>
      <input
        className={input}
        name={name}
        type={kind ?? "text"}
        required={!optional && !keep}
        autoComplete={secret ? "new-password" : "off"}
        maxLength={name === "fromName" ? 255 : undefined}
        min={kind === "number" ? 1 : undefined}
        max={kind === "number" ? 65535 : undefined}
        defaultValue={
          !secret && (typeof saved === "string" || typeof saved === "number")
            ? saved
            : name === "port"
              ? 465
              : ""
        }
        placeholder={
          keep && !optional ? "Leave blank to keep current value" : placeholder
        }
      />
    </label>
  );
}

function Webhook({ item }: { item: Integration }) {
  const [copied, setCopied] = useState(false);
  const [show, setShow] = useState(false);
  const url = item.webhookUrl;
  if (typeof url !== "string") return null;
  const events = Array.isArray(item.eventsToEnable)
    ? item.eventsToEnable.filter((v): v is string => typeof v === "string")
    : [];
  return (
    <section className="space-y-2 rounded-lg border p-3 leading-5">
      <h3 className="font-medium">Webhook</h3>
      <p className="text-muted-foreground">
        {item.type === "stripe"
          ? item.webhookStatus === "automatic"
            ? "subscriber.dev manages this endpoint in Stripe."
            : item.webhookStatus === "manual"
              ? "You manage this endpoint in Stripe."
              : "Add this endpoint in Stripe, then save its signing secret below. Alternatively, grant Webhook Endpoints write access and save again."
          : item.type === "ses"
            ? "Subscribe this HTTPS endpoint to the SNS topic for bounces and complaints."
            : item.type === "postmark"
              ? "Add this private URL to your message stream’s webhooks for bounces and spam complaints."
              : "Add this URL in Resend for bounces and complaints, then save its signing secret below."}
      </p>
      <div className="flex gap-2">
        <input
          aria-label="Webhook URL"
          className={input}
          readOnly
          type={show ? "text" : "password"}
          value={url}
          autoComplete="off"
          onFocus={(e) => e.currentTarget.select()}
        />
        <button type="button" className={button} onClick={() => setShow(!show)}>
          {show ? "Hide" : "Show"}
        </button>
        <button
          type="button"
          className={button}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(url);
              setCopied(true);
            } catch {
              setShow(true);
              window.alert("Select the webhook URL and copy it manually.");
            }
          }}
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      {events.length > 0 && (
        <details className="text-muted-foreground">
          <summary className="cursor-pointer">Events to enable</summary>
          <ul className="mt-1 wrap-anywhere">
            {events.map((event) => (
              <li key={event}>{event}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

export function IntegrationPanel({
  type,
  environment,
  environmentName,
  item: latest,
  primary,
  refresh,
  close,
}: {
  type: Provider;
  environment: string;
  environmentName?: string;
  item?: Integration;
  primary: boolean;
  refresh: () => Promise<Integration | undefined>;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  // Keep the values and version from opening the panel together across background refetches.
  const [item, setItem] = useState(latest);
  const [hostChanged, setHostChanged] = useState(false);
  const [triggerCount, setTriggerCount] = useState<number>();
  const [conflict, setConflict] = useState(false);
  const stale = conflict || item?.updatedAt !== latest?.updatedAt;
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const name = names[type];
  const request = {
    headers: {
      "x-environment-id": environment,
      "x-integration-version": item?.updatedAt ?? "new",
    },
  };
  const warning = "Discard unsaved integration changes?";
  useUnsavedChanges(dirty, warning);
  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  function dismiss() {
    if (!busy && (!dirty || window.confirm(warning))) close();
  }
  async function confirmDisconnect() {
    setConfirm(true);
    setError("");
    if (type !== "stripe") return;
    setBusy(true);
    try {
      const result = await getIntegration(type, {
        headers: { "x-environment-id": environment },
      });
      if (result.status !== 200 || result.data.updatedAt !== item?.updatedAt) {
        setConflict(true);
        void refresh();
        return;
      }
      const data: Integration = { ...result.data };
      if (typeof data.triggerCount !== "number") {
        setConfirm(false);
        setError("Couldn’t check affected workflows. Try again.");
        return;
      }
      setTriggerCount(data.triggerCount);
    } catch (e) {
      setConfirm(false);
      setError(
        errorMessage(e, "Couldn’t check affected workflows. Try again."),
      );
    } finally {
      setBusy(false);
    }
  }
  async function run(action: "primary" | "disconnect" | FormData) {
    if (stale || busy || (confirm && action !== "disconnect")) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (action === "disconnect") await deleteIntegration(type, request);
      else if (action === "primary") await setPrimaryIntegration(type, request);
      else await upsertIntegration(type, configuration(type, action), request);
      const refreshed = await refresh();
      if (
        !refreshed ||
        typeof action === "string" ||
        item ||
        !["resend", "postmark", "ses", "stripe"].includes(type)
      )
        close();
      else {
        setItem(refreshed);
        setDirty(false);
        setNotice(`${name} saved. Review the webhook settings below.`);
        dialog.current?.scrollTo(0, 0);
      }
    } catch (e) {
      if (
        e &&
        typeof e === "object" &&
        "statusCode" in e &&
        e.statusCode === 409
      ) {
        setConflict(true);
        void refresh();
        return;
      }
      setError(
        errorMessage(e, "Couldn’t update this integration. Please try again."),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      aria-labelledby="integration-title"
      onCancel={(e) => {
        e.preventDefault();
        dismiss();
      }}
      className="fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-none w-full max-w-none overflow-auto border-l bg-background text-xs text-foreground shadow-lg backdrop:bg-black/40 motion-safe:open:animate-[subscriber-panel-in_220ms_ease-out] sm:w-[27rem]"
    >
      <div className="flex min-h-full flex-col">
        <header className="flex items-center justify-between gap-3 border-b p-5">
          <div className="min-w-0">
            <h2 id="integration-title" className="text-sm font-semibold">
              {item ? name : "Connect " + name}
            </h2>
            <p className="mt-1 truncate text-muted-foreground">
              {environmentName}
            </p>
          </div>
          <button
            type="button"
            aria-label="Close"
            disabled={busy}
            onClick={dismiss}
            className="rounded-md p-1 hover:bg-foreground/5"
          >
            <TbX size={17} />
          </button>
        </header>
        <form
          key={item ? "edit" : "create"}
          className="flex flex-1 flex-col"
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault();
            void run(new FormData(e.currentTarget));
          }}
          onChange={(event) => {
            if (type === "smtp" && item) {
              const host = event.currentTarget.elements.namedItem("host");
              setHostChanged(
                host instanceof HTMLInputElement &&
                  host.value.trim() !== item.host,
              );
            }
            setConfirm(false);
            setDirty(true);
            setError("");
            setNotice("");
          }}
        >
          <fieldset
            disabled={busy || stale || confirm}
            className="min-w-0 flex-1 space-y-5 p-5"
          >
            {notice && (
              <p
                role="status"
                className="text-emerald-700 dark:text-emerald-400"
              >
                {notice}
              </p>
            )}
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-medium">Connection</h3>
              <a
                className="text-muted-foreground hover:underline"
                href={DOCS_URL + "/integrations/" + type}
                target="_blank"
                rel="noreferrer"
              >
                Setup guide ↗
              </a>
            </div>
            {item && <Webhook item={item} />}
            {type === "stripe" && (
              <p className="leading-5 text-muted-foreground">
                Allow read access to Customers. With write access to Webhook
                Endpoints, subscriber.dev sets up the webhook automatically.
              </p>
            )}
            {type === "cloudflare" && (
              <p className="leading-5 text-muted-foreground">
                Include a zone ID to track bounces.
              </p>
            )}
            {item && (
              <p className="leading-5 text-muted-foreground">
                {hostChanged
                  ? "Enter both the username and password for the new SMTP host."
                  : "Leave credentials blank to keep the saved values."}
              </p>
            )}
            {fields[type].map((field) =>
              field.name === "webhookSecret" &&
              (!item || item.webhookStatus === "automatic") ? null : (
                <Setting
                  key={field.name}
                  field={field}
                  item={
                    hostChanged && field.kind === "password" ? undefined : item
                  }
                />
              ),
            )}
            {type !== "stripe" && (
              <>
                <h3 className="border-t pt-5 font-medium">Sender</h3>
                {sender.map((field) => (
                  <Setting key={field.name} field={field} item={item} />
                ))}
              </>
            )}
            {item && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-5">
                {type !== "stripe" && !primary && (
                  <button
                    type="button"
                    className={button}
                    disabled={dirty || confirm}
                    onClick={() => void run("primary")}
                  >
                    Make primary
                  </button>
                )}
                <button
                  type="button"
                  disabled={dirty || confirm}
                  className="text-red-600 hover:underline disabled:opacity-50 dark:text-red-400"
                  onClick={() => void confirmDisconnect()}
                >
                  Disconnect
                </button>
              </div>
            )}
          </fieldset>
          <footer className="sticky bottom-0 space-y-3 border-t bg-background p-5">
            {error && (
              <p
                role="alert"
                className="wrap-anywhere text-red-600 dark:text-red-400"
              >
                {error}
              </p>
            )}
            {stale && !busy ? (
              <>
                <p role="alert">
                  This integration changed. Reopen it to review the latest
                  settings before saving.
                </p>
                <button type="button" className={button} onClick={dismiss}>
                  Close panel
                </button>
              </>
            ) : confirm ? (
              <div className="space-y-3 leading-5">
                <p>
                  Disconnect {name} from {environmentName}?{" "}
                  {type === "stripe"
                    ? "Stripe events will stop triggering and ending workflows."
                    : "Emails will use the remaining providers. Without a provider, email delivery will stop."}
                </p>
                {type === "stripe" && (
                  <>
                    {item?.webhookEndpointId ? (
                      <p>
                        subscriber.dev will also try to delete the webhook
                        endpoint it created in Stripe.
                      </p>
                    ) : (
                      item?.webhookStatus === "manual" && (
                        <p>
                          You’ll need to remove the webhook endpoint in Stripe
                          yourself.
                        </p>
                      )
                    )}
                    <p>
                      {triggerCount === undefined ? (
                        "Checking affected workflows…"
                      ) : (
                        <span>
                          Triggers and exit conditions affected{" "}
                          <strong>{triggerCount}</strong>
                        </span>
                      )}
                    </p>
                  </>
                )}
                <div className="flex gap-3">
                  <button
                    type="button"
                    className={button}
                    disabled={busy}
                    onClick={() => {
                      setConfirm(false);
                      setTriggerCount(undefined);
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="rounded-md bg-red-600 px-3 py-2 text-white"
                    disabled={busy}
                    onClick={() => void run("disconnect")}
                  >
                    {busy && (type !== "stripe" || triggerCount !== undefined)
                      ? "Disconnecting…"
                      : "Disconnect " + name}
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  className={button}
                  disabled={busy}
                  onClick={dismiss}
                >
                  {notice ? "Done" : "Cancel"}
                </button>
                <button className={listCreateClass} disabled={busy || confirm}>
                  {busy ? "Saving…" : item ? "Save changes" : "Connect"}
                </button>
              </div>
            )}
          </footer>
        </form>
      </div>
    </dialog>
  );
}
