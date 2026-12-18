import { Switch } from "@headlessui/react";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { TbCheck, TbCopy } from "react-icons/tb";

import type {
  getWorkspacesResponse,
  UpdateWorkspaceDto,
  WorkspaceDto,
} from "@subscriber.dev/api-client/hooks";
import { updateWorkspace } from "@subscriber.dev/api-client/hooks";

import { useUnsavedChanges } from "~/hooks/useUnsavedChanges";
import { useWorkspaceBilling } from "~/hooks/useWorkspaceBilling";
import { errorMessage } from "./errorMessage";
import { listCreateClass } from "./ListSearchHeader";

const section =
  "grid gap-5 border-b pb-7 @2xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] @2xl:gap-12";
const field =
  "block w-full rounded-md border bg-background px-3 py-2 leading-5 outline-none focus:border-foreground/40 focus:ring-2 focus:ring-foreground/10";

function WorkspaceId({ value }: { value: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<"copied" | "manual">();
  useEffect(() => {
    if (!status) return;
    const timer = window.setTimeout(() => setStatus(undefined), 3000);
    return () => window.clearTimeout(timer);
  }, [status]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setStatus("copied");
    } catch {
      input.current?.select();
      setStatus("manual");
    }
  }
  return (
    <div className="space-y-2">
      <label className="block font-medium" htmlFor="workspace-id">
        Workspace ID
      </label>
      <div className="relative">
        <input
          id="workspace-id"
          ref={input}
          value={value}
          readOnly
          onFocus={(event) => event.currentTarget.select()}
          className={field + " pr-10 text-muted-foreground"}
        />
        <button
          type="button"
          aria-label="Copy workspace ID"
          title="Copy workspace ID"
          onClick={() => void copy()}
          className="absolute inset-y-0 right-0 grid w-10 place-items-center text-muted-foreground hover:text-foreground"
        >
          {status === "copied" ? <TbCheck size={16} /> : <TbCopy size={16} />}
        </button>
      </div>
      <span
        role="status"
        className={status === "manual" ? "text-muted-foreground" : "sr-only"}
      >
        {status === "copied"
          ? "Workspace ID copied"
          : status === "manual"
            ? "Copy the selected ID manually."
            : ""}
      </span>
    </div>
  );
}

export default function GeneralSettings({
  workspace,
  user,
  onLeaveWarning,
}: {
  workspace: WorkspaceDto;
  user: string;
  onLeaveWarning: (warning: string) => void;
}) {
  const client = useQueryClient();
  const { billing, query, disabled } = useWorkspaceBilling(
    user,
    workspace.publicId,
  );
  const paid = !!billing?.enabled && billing.plan !== "free";
  const [draft, setDraft] = useState<UpdateWorkspaceDto>({});
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const name = draft.name ?? workspace.name;
  const address = draft.postalAddress ?? workspace.postalAddress ?? "";
  const poweredBy = draft.poweredBy ?? workspace.poweredBy;
  const changes: UpdateWorkspaceDto = {};
  if (draft.name !== undefined && name.trim() !== workspace.name.trim())
    changes.name = name.trim();
  if (
    draft.postalAddress !== undefined &&
    address.trim() !== (workspace.postalAddress ?? "").trim()
  )
    changes.postalAddress = address.trim() || null;
  if (paid && poweredBy !== workspace.poweredBy) changes.poweredBy = poweredBy;
  const dirty = Object.keys(changes).length > 0;
  const warning = saving
    ? "Your workspace changes are still saving. Leave anyway?"
    : dirty
      ? "Discard unsaved workspace changes?"
      : "";
  useUnsavedChanges(!!warning, warning);
  useEffect(() => {
    onLeaveWarning(warning);
    return () => onLeaveWarning("");
  }, [onLeaveWarning, warning]);

  function edit(next: UpdateWorkspaceDto) {
    setError("");
    setSaved(false);
    // A reverted field must follow future workspace refreshes again.
    if (next.name === workspace.name) delete next.name;
    if (next.postalAddress === (workspace.postalAddress ?? ""))
      delete next.postalAddress;
    if (next.poweredBy === workspace.poweredBy) delete next.poweredBy;
    setDraft(next);
  }

  async function save() {
    if (saving || !dirty || !name.trim()) return;
    setSaving(true);
    setError("");
    try {
      const result = await updateWorkspace(workspace.publicId, changes);
      if (
        result.status !== 200 ||
        result.data.publicId !== workspace.publicId ||
        Object.entries(changes).some(
          ([key, value]) =>
            result.data[key as keyof UpdateWorkspaceDto] !== value,
        )
      ) {
        setError("Some changes weren’t saved. Try again.");
        return;
      }
      const queryKey = ["dashboard", user, "workspaces"];
      await client.cancelQueries({ queryKey });
      client.setQueryData<getWorkspacesResponse>(
        queryKey,
        (previous) =>
          previous && {
            ...previous,
            data: previous.data.map((item) =>
              item.publicId === workspace.publicId ? result.data : item,
            ),
          },
      );
      setDraft({});
      setSaved(true);
    } catch (e) {
      setError(errorMessage(e, "Couldn’t save workspace settings. Try again."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      className="@container space-y-7 text-xs"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <section className={section}>
        <div>
          <h2 className="text-sm font-medium">Workspace</h2>
          <p className="mt-1.5 leading-5 text-muted-foreground">
            These settings apply to all environments.
          </p>
        </div>
        <div className="min-w-0 space-y-5">
          <label className="grid gap-2">
            <span className="font-medium">Workspace name</span>
            <input
              className={field}
              required
              maxLength={255}
              value={name}
              disabled={saving}
              onChange={(event) => edit({ ...draft, name: event.target.value })}
            />
          </label>
          {!name.trim() && (
            <p role="alert" className="text-red-600 dark:text-red-400">
              Enter a workspace name.
            </p>
          )}
          <WorkspaceId value={workspace.publicId} />
        </div>
      </section>
      <section className={section}>
        <div>
          <h2 className="text-sm font-medium">Email footer</h2>
          <p className="mt-1.5 leading-5 text-muted-foreground">
            Shown at the bottom of every email you send.
          </p>
        </div>
        <div className="min-w-0 space-y-5">
          <label className="grid gap-2">
            <span className="font-medium">Postal address</span>
            <textarea
              rows={3}
              maxLength={500}
              value={address}
              disabled={saving}
              placeholder="Your business address"
              className={field + " resize-y"}
              onChange={(event) =>
                edit({ ...draft, postalAddress: event.target.value })
              }
            />
          </label>
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-medium" id="branding">
                Powered by subscriber.dev
              </p>
              <p
                className="mt-1 leading-5 text-muted-foreground"
                id="branding-info"
              >
                {disabled
                  ? "Branding is always shown on this installation."
                  : query.isError && !billing
                    ? "Couldn’t verify your plan."
                    : !billing
                      ? "Checking plan…"
                      : paid
                        ? "Include a link to subscriber.dev."
                        : "Upgrade to a paid plan to remove branding."}
              </p>
            </div>
            <Switch
              aria-labelledby="branding"
              aria-describedby="branding-info"
              checked={!paid || poweredBy}
              disabled={saving || !paid}
              onChange={(value) => edit({ ...draft, poweredBy: value })}
              className="group flex h-4 w-7 shrink-0 items-center rounded-full bg-muted-foreground/40 p-0.5 transition-colors disabled:cursor-not-allowed disabled:opacity-45 data-checked:bg-foreground"
            >
              <span className="size-3 rounded-full bg-background shadow-sm transition-transform group-data-checked:translate-x-3" />
            </Switch>
          </div>
        </div>
      </section>
      <div className="flex flex-wrap items-center justify-end gap-3 pb-8">
        {error && (
          <p role="alert" className="mr-auto text-red-600 dark:text-red-400">
            {error}
          </p>
        )}
        {saved && (
          <p role="status" className="text-muted-foreground">
            Changes saved
          </p>
        )}
        {dirty && (
          <button
            type="button"
            disabled={saving}
            className="rounded-md border px-3 py-2 hover:bg-border/40"
            onClick={() => edit({})}
          >
            Cancel
          </button>
        )}
        <button
          className={listCreateClass}
          disabled={!dirty || saving || !name.trim()}
        >
          {saving ? "Saving…" : "Save changes"}
        </button>
      </div>
    </form>
  );
}
