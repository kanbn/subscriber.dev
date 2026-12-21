import Link from "next/link";
import { useRouter } from "next/router";
import { Dialog, DialogPanel, DialogTitle } from "@headlessui/react";
import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";

import type { getWorkspacesResponse } from "@subscriber.dev/api-client/hooks";
import { createWorkspace } from "@subscriber.dev/api-client/hooks";

import { errorMessage } from "./errorMessage";
import { listCreateClass } from "./ListSearchHeader";
import { monoStack } from "./Marketing";

export function CreateWorkspace({
  user,
  canLeave,
  onClose,
}: {
  user: string;
  canLeave: () => boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const client = useQueryClient();
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [created, setCreated] = useState("");
  const form = useRef<HTMLFormElement>(null);
  const trimmed = name.trim();

  async function submit() {
    if (!trimmed || saving || created || !canLeave()) return;
    setSaving(true);
    setError("");
    const element = form.current;
    const queryKey = ["dashboard", user, "workspaces"];
    try {
      const { data } = await createWorkspace({ name: trimmed });
      const href = `/workspaces/${encodeURIComponent(data.workspace.publicId)}/environments/${encodeURIComponent(data.environment.publicId)}/overview`;
      await client.cancelQueries({ queryKey });
      client.setQueryData<getWorkspacesResponse>(queryKey, (previous) => {
        if (
          !previous ||
          previous.data.some(
            (item) => item.publicId === data.workspace.publicId,
          )
        )
          return previous;
        return {
          ...previous,
          data: [
            ...previous.data,
            { ...data.workspace, postalAddress: null, poweredBy: true },
          ],
        };
      });
      void client.invalidateQueries({ queryKey });
      if (!element?.isConnected) return;
      setCreated(href);
      if (await router.push(href)) onClose();
    } catch (e) {
      setError(
        errorMessage(
          e,
          "Couldn’t create the workspace. Check your workspaces before retrying.",
        ),
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open
      onClose={() => {
        if (!saving) onClose();
      }}
      className="fixed inset-0 z-50"
    >
      <div className="fixed inset-0 bg-black/40" aria-hidden />
      <div className="fixed inset-0 grid place-items-center overflow-y-auto p-4">
        <DialogPanel
          style={{ fontFamily: monoStack }}
          className="w-full max-w-sm rounded-lg border bg-background p-5 text-xs text-foreground shadow-lg"
        >
          <form
            ref={form}
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <DialogTitle className="text-sm font-semibold">
              Create workspace
            </DialogTitle>
            <label className="block space-y-2 font-medium">
              <span className="block">Workspace name</span>
              <input
                data-autofocus
                required
                disabled={saving || !!created}
                maxLength={255}
                autoComplete="organization"
                placeholder="Acme"
                className="block w-full rounded-md border bg-background px-3 py-2 font-normal outline-none focus:border-foreground/40 focus:ring-2 focus:ring-foreground/10"
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                  setError("");
                }}
              />
            </label>
            {error && !created && (
              <p role="alert" className="text-red-600 dark:text-red-400">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={saving}
                className="rounded-md border px-3 py-2 hover:bg-border/50"
                onClick={onClose}
              >
                Cancel
              </button>
              {created ? (
                <Link className={listCreateClass} href={created}>
                  Open workspace
                </Link>
              ) : (
                <button
                  className={listCreateClass}
                  type="submit"
                  disabled={saving || !trimmed}
                >
                  {saving ? "Creating…" : "Create workspace"}
                </button>
              )}
            </div>
          </form>
        </DialogPanel>
      </div>
    </Dialog>
  );
}
