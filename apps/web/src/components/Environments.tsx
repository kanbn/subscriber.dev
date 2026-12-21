import Link from "next/link";
import { useRouter } from "next/router";
import { Menu, MenuButton, MenuItem, MenuItems } from "@headlessui/react";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { TbCheck, TbCopy, TbDots, TbPencil, TbPlus, TbX } from "react-icons/tb";

import type {
  EnvironmentDto,
  listEnvironmentsResponse,
  WorkspaceDto,
} from "@subscriber.dev/api-client/hooks";
import {
  createEnvironment,
  renameEnvironment,
} from "@subscriber.dev/api-client/hooks";

import { useUnsavedChanges } from "~/hooks/useUnsavedChanges";
import { errorMessage } from "./errorMessage";
import { listCreateClass } from "./ListSearchHeader";
import { menuContentClass, menuItemClass } from "./menuStyles";

function CopyId({ id }: { id: string }) {
  const [status, setStatus] = useState<"copied" | "manual">();
  const value = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!status) return;
    const timer = window.setTimeout(() => setStatus(undefined), 2500);
    return () => window.clearTimeout(timer);
  }, [status]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(id);
      setStatus("copied");
    } catch {
      if (value.current)
        window.getSelection()?.selectAllChildren(value.current);
      setStatus("manual");
    }
  }
  return (
    <div className="relative z-10 flex w-fit max-w-full items-center gap-1 text-[11px] text-muted-foreground">
      <span ref={value} className="truncate select-all">
        {id}
      </span>
      <button
        className="shrink-0 rounded p-1 hover:bg-border/60 hover:text-foreground"
        aria-label={`Copy environment ID ${id}`}
        title="Copy environment ID"
        onClick={() => void copy()}
      >
        {status === "copied" ? <TbCheck size={13} /> : <TbCopy size={13} />}
      </button>
      <span role="status" className={status === "manual" ? "" : "sr-only"}>
        {status === "copied"
          ? "ID copied"
          : status === "manual"
            ? "Copy manually"
            : ""}
      </span>
    </div>
  );
}

export default function Environments({
  user,
  workspace,
  items,
  currentId,
  loading,
  retry,
  href,
}: {
  user: string;
  workspace?: WorkspaceDto;
  items: EnvironmentDto[];
  currentId: string;
  loading: boolean;
  retry?: () => void;
  href: (id: string) => string;
}) {
  const router = useRouter();
  const [panel, setPanel] = useState<"create" | { publicId: string }>();
  const creating = panel === "create";
  const selected =
    !creating && panel
      ? items.find((item) => item.publicId === panel.publicId)
      : undefined;
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 3000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const client = useQueryClient();
  const queryKey = ["dashboard", user, workspace?.publicId, "environments"];
  const add = workspace?.canDelete && (
    <button
      className={listCreateClass + " flex items-center gap-1.5"}
      onClick={() => {
        setNotice("");
        setPanel("create");
      }}
    >
      <TbPlus size={14} aria-hidden />
      Create environment
    </button>
  );
  async function saved(
    item: EnvironmentDto,
    element: HTMLDialogElement | null,
  ) {
    await client.cancelQueries({ queryKey });
    client.setQueryData<listEnvironmentsResponse>(queryKey, (previous) => {
      if (previous?.status !== 200) return previous;
      const list = previous.data.environments;
      const environments = list.some((row) => row.publicId === item.publicId)
        ? list.map((row) => (row.publicId === item.publicId ? item : row))
        : [...list, item];
      return { ...previous, data: { environments } };
    });
    if (!element?.isConnected) return;
    setPanel(undefined);
    // The dashboard already resolves the unscoped first-environment route.
    if (creating && (currentId || router.query.environmentPublicId))
      await router.push(href(item.publicId));
    setNotice(creating ? "Environment created." : "Environment renamed.");
  }
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-medium">Environments</h2>
        {!!items.length && !retry && add}
      </div>
      {notice && (
        <p role="status" className="mb-4 text-xs text-muted-foreground">
          {notice}
        </p>
      )}
      {retry ? (
        <p role="alert" className="text-xs">
          Couldn’t load environments.{" "}
          <button className="underline" onClick={retry}>
            Retry
          </button>
        </p>
      ) : loading || !workspace ? (
        <div
          aria-label="Loading environments"
          className="h-36 rounded-md bg-foreground/5 motion-safe:animate-pulse"
        />
      ) : items.length === 0 ? (
        <div className="grid justify-items-center gap-4 rounded-lg border py-12 text-xs">
          <p>No environments yet</p>
          {add}
        </div>
      ) : (
        <ul className="divide-y rounded-lg border text-xs">
          {items.map((item) => {
            const current = item.publicId === currentId;
            return (
              <li
                key={item.publicId}
                className="relative flex items-center gap-4 px-4 py-3 first:rounded-t-lg last:rounded-b-lg hover:bg-foreground/[0.025]"
              >
                <div className="min-w-0 flex-1">
                  <div className="mb-0.5 flex items-center gap-2">
                    <Link
                      href={href(item.publicId)}
                      aria-current={current ? "true" : undefined}
                      aria-label={
                        current ? item.name : `Switch to ${item.name}`
                      }
                      title={item.name}
                      className="truncate font-medium after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-foreground/40 focus-visible:after:ring-inset"
                    >
                      {item.name}
                    </Link>
                    {current && (
                      <span className="rounded bg-foreground/5 px-1.5 py-0.5 text-[10px] text-muted-foreground">
                        Current
                      </span>
                    )}
                  </div>
                  <CopyId id={item.publicId} />
                </div>
                {workspace.canDelete && (
                  <Menu>
                    <MenuButton
                      className="relative rounded-md p-2 text-muted-foreground hover:bg-border/50 data-open:bg-border/50"
                      aria-label={`Actions for ${item.name}`}
                    >
                      <TbDots size={16} />
                    </MenuButton>
                    <MenuItems
                      anchor="bottom end"
                      className={menuContentClass + " w-36 [--anchor-gap:4px]"}
                    >
                      <MenuItem>
                        <button
                          className={menuItemClass}
                          onClick={() => {
                            setNotice("");
                            setPanel({ publicId: item.publicId });
                          }}
                        >
                          <TbPencil size={14} aria-hidden />
                          Rename
                        </button>
                      </MenuItem>
                    </MenuItems>
                  </Menu>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {workspace?.canDelete && (creating || selected) && (
        <EnvironmentPanel
          key={creating ? "create" : selected?.publicId}
          workspace={workspace}
          item={creating ? undefined : selected}
          items={items}
          saved={saved}
          close={() => setPanel(undefined)}
          refresh={() => void client.invalidateQueries({ queryKey })}
        />
      )}
    </>
  );
}

function EnvironmentPanel({
  workspace,
  item,
  items,
  close,
  saved,
  refresh,
}: {
  workspace: WorkspaceDto;
  item?: EnvironmentDto;
  items: EnvironmentDto[];
  close: () => void;
  saved: (
    item: EnvironmentDto,
    element: HTMLDialogElement | null,
  ) => Promise<void>;
  refresh: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState<string>();
  const name = draft ?? item?.name ?? "";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const trimmed = name.trim();
  const dirty = trimmed !== (item?.name.trim() ?? "");
  const duplicate = items.some(
    (row) =>
      row.publicId !== item?.publicId &&
      row.name.trim().toLowerCase() === trimmed.toLowerCase(),
  );
  const valid = !!trimmed && dirty && !duplicate;
  const title = item ? "Rename environment" : "Create environment";
  const warning = "Discard unsaved environment changes?";
  useUnsavedChanges(
    dirty || busy,
    busy ? "The environment is still saving. Leave anyway?" : warning,
  );
  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  function dismiss() {
    if (!busy && (!dirty || window.confirm(warning))) close();
  }
  async function submit() {
    if (busy || !valid) return;
    setBusy(true);
    setError("");
    try {
      const input = { name: trimmed };
      const result = item
        ? await renameEnvironment(workspace.publicId, item.publicId, input)
        : await createEnvironment(workspace.publicId, input);
      if (result.status === 200 || result.status === 201) {
        await saved(result.data, dialog.current);
      } else {
        refresh();
        setError(
          "Couldn’t save the environment. Check the list and try again.",
        );
      }
    } catch (e) {
      refresh();
      setError(
        errorMessage(
          e,
          "Couldn’t save the environment. Check the list before retrying.",
        ),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      aria-labelledby="environment-title"
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
      className="fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-none w-full max-w-none overflow-auto border-l bg-background text-xs text-foreground shadow-lg backdrop:bg-black/40 motion-safe:open:animate-[subscriber-panel-in_220ms_ease-out] sm:w-[27rem]"
    >
      <form
        className="flex min-h-full flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <header className="flex items-center justify-between gap-3 border-b p-5">
          <div className="min-w-0">
            <h2 id="environment-title" className="text-sm font-semibold">
              {title}
            </h2>
            <p className="mt-1 truncate text-muted-foreground">
              {workspace.name}
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            aria-label="Close"
            className="rounded-md p-1 hover:bg-foreground/5"
            onClick={dismiss}
          >
            <TbX size={17} />
          </button>
        </header>
        <div className="flex-1 space-y-4 p-5">
          <label className="grid gap-2 font-medium">
            Name
            <input
              autoFocus
              required
              disabled={busy}
              maxLength={255}
              autoComplete="off"
              placeholder="e.g. Staging"
              value={name}
              onChange={(event) => {
                setDraft(event.target.value);
                setError("");
              }}
              className="min-w-0 rounded-md border bg-background px-3 py-2 font-normal outline-none focus:ring-2 focus:ring-foreground/10"
            />
          </label>
          {duplicate && (
            <p role="alert" className="text-red-600 dark:text-red-400">
              An environment with this name already exists.
            </p>
          )}
          <p className="leading-5 text-muted-foreground">
            {item
              ? "The environment ID and slug will stay the same."
              : "Each environment has its own subscribers, workflows, integrations and API keys. All environments share plan usage and can send real emails."}
          </p>
        </div>
        <footer className="sticky bottom-0 space-y-3 border-t bg-background p-5">
          {error && !duplicate && (
            <p role="alert" className="text-red-600 dark:text-red-400">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={busy}
              className="rounded-md border px-3 py-2 hover:bg-foreground/5"
              onClick={dismiss}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || !valid}
              className={listCreateClass}
            >
              {busy ? "Saving…" : item ? "Save changes" : title}
            </button>
          </div>
        </footer>
      </form>
    </dialog>
  );
}
