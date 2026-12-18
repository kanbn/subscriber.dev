import { useEffect, useRef, useState } from "react";
import { TbCheck, TbCopy, TbEye, TbEyeOff, TbX } from "react-icons/tb";

import type { ListEnvironmentKeysResponseDtoKeysItem } from "@subscriber.dev/api-client/hooks";
import type { EnvironmentKeyScope } from "@subscriber.dev/shared/environmentKeys";
import {
  createEnvironmentKey,
  revokeEnvironmentKey,
} from "@subscriber.dev/api-client/hooks";
import {
  ALL_ENVIRONMENT_KEY_SCOPES,
  ENVIRONMENT_KEY_PRESETS,
  ENVIRONMENT_KEY_SCOPES,
} from "@subscriber.dev/shared/environmentKeys";

import { useUnsavedChanges } from "~/hooks/useUnsavedChanges";
import { errorMessage } from "./errorMessage";
import { listCreateClass } from "./ListSearchHeader";

type Scope = EnvironmentKeyScope;
type Access = keyof typeof ENVIRONMENT_KEY_PRESETS | "custom";
const button =
  "rounded-md border px-3 py-2 text-xs hover:bg-foreground/5 disabled:opacity-50";
const timestamp = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
});

function Permissions({
  scopes,
  toggle,
}: {
  scopes: readonly Scope[];
  toggle?: (scope: Scope) => void;
}) {
  return (
    <ul className="divide-y rounded-lg border">
      {(toggle ? ALL_ENVIRONMENT_KEY_SCOPES : scopes).map((scope) => {
        const description = (
          <span className="min-w-0">
            <span className="block font-medium">{scope}</span>
            <span className="mt-1 block leading-5 text-muted-foreground">
              {ENVIRONMENT_KEY_SCOPES[scope]}
            </span>
          </span>
        );
        return (
          <li key={scope}>
            {toggle ? (
              <label className="flex cursor-pointer gap-3 p-3 hover:bg-foreground/5">
                <input
                  className="mt-0.5 size-3.5 shrink-0 accent-foreground"
                  type="checkbox"
                  checked={scopes.includes(scope)}
                  onChange={() => toggle(scope)}
                />
                {description}
              </label>
            ) : (
              <div className="p-3">{description}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function ApiKeyPanel({
  item,
  environment,
  environmentName,
  close,
  refresh,
}: {
  item?: ListEnvironmentKeysResponseDtoKeysItem;
  environment: string;
  environmentName?: string;
  close: () => void;
  refresh: (message: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState("");
  const [access, setAccess] = useState<Access>("limited");
  const [custom, setCustom] = useState<Scope[]>([]);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Keep the one-time secret out of the query and mutation caches.
  const [secret, setSecret] = useState("");
  const [copied, setCopied] = useState(false);
  const [visible, setVisible] = useState(false);
  const request = { headers: { "x-environment-id": environment } };
  const warning = secret
    ? "Close without copying? You won’t be able to see this key again."
    : "Discard this API key draft?";
  const canCreate = !!name.trim() && (access !== "custom" || custom.length > 0);
  const dirty =
    !item &&
    (secret
      ? !copied
      : !!name.trim() || access !== "limited" || custom.length > 0);
  useUnsavedChanges(
    dirty || busy,
    busy ? "A request is still in progress. Leave this page?" : warning,
  );
  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  function dismiss() {
    if (!busy && (!dirty || window.confirm(warning))) close();
  }
  function unknownCreation() {
    refresh(
      `Couldn’t confirm whether “${name.trim()}” was created. Check the list before retrying. If a new key appeared, revoke it first.`,
    );
    close();
  }
  async function create() {
    if (busy || item || secret || !canCreate) return;
    setBusy(true);
    setError("");
    try {
      const result = await createEnvironmentKey(
        {
          name: name.trim(),
          ...(access === "custom" ? { scopes: custom } : { access }),
        },
        request,
      );
      // The fetch client can return undefined for a truncated JSON body.
      const data: unknown = result.data;
      if (
        result.status !== 201 ||
        !data ||
        typeof data !== "object" ||
        !("key" in data) ||
        typeof data.key !== "string" ||
        !data.key
      ) {
        unknownCreation();
        return;
      }
      setSecret(data.key);
      dialog.current?.scrollTo(0, 0);
      refresh("");
    } catch (e) {
      // Only a definitive client rejection is safe to retry in place.
      if (
        e &&
        typeof e === "object" &&
        "statusCode" in e &&
        typeof e.statusCode === "number" &&
        e.statusCode >= 400 &&
        e.statusCode < 500 &&
        e.statusCode !== 408
      ) {
        setError(errorMessage(e, "Couldn’t create the API key."));
      } else {
        unknownCreation();
      }
    } finally {
      setBusy(false);
    }
  }
  async function revoke() {
    if (!item || !confirm || busy) return;
    setBusy(true);
    setError("");
    try {
      await revokeEnvironmentKey(item.publicId, request);
      refresh("API key revoked.");
      close();
    } catch (e) {
      if (
        e &&
        typeof e === "object" &&
        "statusCode" in e &&
        e.statusCode === 404
      ) {
        refresh("This key is no longer available.");
        close();
      } else
        setError(errorMessage(e, "Couldn’t revoke the API key. Try again."));
    } finally {
      setBusy(false);
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(secret);
      setCopied(true);
      setError("");
    } catch {
      setCopied(false);
      setError(
        visible
          ? "Select the key and copy it manually."
          : "Couldn’t copy the key. Use Show to copy it manually.",
      );
    }
  }
  return (
    <dialog
      ref={dialog}
      aria-labelledby="key-title"
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
      className="fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-none w-full max-w-none overflow-auto border-l bg-background text-xs text-foreground shadow-lg backdrop:bg-black/40 motion-safe:open:animate-[subscriber-panel-in_220ms_ease-out] sm:w-[27rem]"
    >
      <div className="flex min-h-full flex-col">
        <header className="flex items-center justify-between gap-3 border-b p-5">
          <div className="min-w-0">
            <h2 id="key-title" className="text-sm font-semibold wrap-anywhere">
              {item?.name ?? (secret ? "API key created" : "Create API key")}
            </h2>
            <p className="mt-1 truncate text-muted-foreground">
              {environmentName}
            </p>
          </div>
          <button
            aria-label="Close"
            disabled={busy}
            onClick={dismiss}
            className="rounded-md p-1 hover:bg-foreground/5"
          >
            <TbX size={17} />
          </button>
        </header>
        {item ? (
          <div className="flex-1 space-y-5 p-5">
            <dl className="grid grid-cols-[auto_1fr] gap-3">
              <dt className="text-muted-foreground">Key prefix</dt>
              <dd>{item.start}…</dd>
              <dt className="text-muted-foreground">Created</dt>
              <dd>{timestamp.format(Date.parse(item.createdAt))}</dd>
              <dt className="text-muted-foreground">Last used</dt>
              <dd>
                {item.lastUsedAt
                  ? timestamp.format(Date.parse(item.lastUsedAt))
                  : "Never"}
              </dd>
            </dl>
            <h3 className="font-medium">Permissions ({item.scopes.length})</h3>
            <Permissions scopes={item.scopes} />
          </div>
        ) : secret ? (
          <div className="flex-1 space-y-4 p-5">
            <p role="status" className="leading-5 wrap-anywhere">
              Save <strong>{name.trim()}</strong> somewhere secure. You won’t be
              able to see this key again.
            </p>
            <div className="rounded-lg border p-3">
              <code
                className={`block leading-5 wrap-anywhere ${visible ? "select-all" : "select-none"}`}
                onCopy={() => {
                  if (visible && window.getSelection()?.toString() === secret) {
                    setCopied(true);
                    setError("");
                  }
                }}
              >
                {visible ? secret : secret.slice(0, 12) + "••••••••••••••••"}
              </code>
              <div className="mt-3 flex gap-2">
                <button
                  autoFocus
                  className={button + " flex items-center gap-2"}
                  onClick={() => void copy()}
                >
                  {copied ? <TbCheck size={15} /> : <TbCopy size={15} />}
                  {copied ? "Copied" : "Copy key"}
                </button>
                <button
                  className={button + " flex items-center gap-2"}
                  onClick={() => {
                    setVisible(!visible);
                    setError("");
                  }}
                >
                  {visible ? <TbEyeOff size={15} /> : <TbEye size={15} />}
                  {visible ? "Hide" : "Show"}
                </button>
              </div>
            </div>
            <p className="leading-5 text-muted-foreground">
              Use the key in the <code>x-api-key</code> header on your server.
              Keep it out of browser code and source control.
            </p>
          </div>
        ) : (
          <form
            id="create-key"
            className="flex-1 p-5"
            onSubmit={(event) => {
              event.preventDefault();
              void create();
            }}
          >
            <fieldset disabled={busy} className="min-w-0 space-y-5">
              <label className="grid gap-1.5">
                Name
                <input
                  autoFocus
                  required
                  maxLength={255}
                  autoComplete="off"
                  placeholder="e.g. Checkout service"
                  className="min-w-0 rounded-md border bg-background px-3 py-2 outline-none focus:ring-2 focus:ring-foreground/10"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <fieldset>
                <legend className="mb-2 font-medium">Access</legend>
                <div className="grid grid-cols-3 rounded-md border p-1">
                  {(["limited", "full", "custom"] as const).map((value) => (
                    <label key={value} className="cursor-pointer">
                      <input
                        className="peer sr-only"
                        type="radio"
                        name="access"
                        value={value}
                        checked={access === value}
                        onChange={() => setAccess(value)}
                      />
                      <span className="block rounded py-1.5 text-center text-muted-foreground capitalize peer-checked:bg-foreground/10 peer-checked:text-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-foreground/30">
                        {value}
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
              {access === "custom" ? (
                <>
                  <p className="text-muted-foreground">
                    Select permissions ({custom.length} selected)
                  </p>
                  <Permissions
                    scopes={custom}
                    toggle={(scope) =>
                      setCustom((prev) =>
                        prev.includes(scope)
                          ? prev.filter((s) => s !== scope)
                          : [...prev, scope],
                      )
                    }
                  />
                </>
              ) : (
                <>
                  {access === "full" && (
                    <p className="leading-5 text-muted-foreground">
                      This key will have every API key permission in this
                      environment.
                    </p>
                  )}
                  <Permissions scopes={ENVIRONMENT_KEY_PRESETS[access]} />
                </>
              )}
            </fieldset>
          </form>
        )}
        <footer className="sticky bottom-0 space-y-3 border-t bg-background p-5">
          {error && (
            <p role="alert" className="text-red-600 dark:text-red-400">
              {error}
            </p>
          )}
          {confirm && item && (
            <p className="leading-5 wrap-anywhere">
              Revoke <strong>{item.name}</strong> ({item.start}…) in{" "}
              {environmentName}? Requests using this key will fail immediately.
              This cannot be undone.
            </p>
          )}
          <div
            className={`flex gap-2 ${confirm ? "justify-between" : "justify-end"}`}
          >
            {secret ? (
              <button className={listCreateClass} onClick={dismiss}>
                Done
              </button>
            ) : (
              <>
                <button
                  className={button}
                  disabled={busy}
                  onClick={() => {
                    if (confirm) {
                      setConfirm(false);
                      setError("");
                    } else dismiss();
                  }}
                >
                  Cancel
                </button>
                {item ? (
                  confirm ? (
                    <button
                      key="confirm"
                      className="rounded-md bg-red-600 px-3 py-2 text-white disabled:opacity-50"
                      disabled={busy}
                      onClick={() => void revoke()}
                    >
                      {busy ? "Revoking…" : "Confirm revocation"}
                    </button>
                  ) : (
                    <button
                      className={
                        button +
                        " order-first mr-auto text-red-600 dark:text-red-400"
                      }
                      onClick={() => setConfirm(true)}
                    >
                      Revoke key
                    </button>
                  )
                ) : (
                  <button
                    type="submit"
                    form="create-key"
                    className={listCreateClass}
                    disabled={busy || !canCreate}
                  >
                    {busy ? "Creating…" : "Create API key"}
                  </button>
                )}
              </>
            )}
          </div>
        </footer>
      </div>
    </dialog>
  );
}
