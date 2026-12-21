import Link from "next/link";
import { Dialog, DialogPanel, DialogTitle } from "@headlessui/react";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { TbPlug } from "react-icons/tb";

import type {
  AgentResponseDto,
  getCurrentUserResponse,
  listAgentsResponse,
  UpdateUserDto,
  UserResponseDto,
} from "@subscriber.dev/api-client/hooks";
import {
  disconnectAgent,
  updateCurrentUser,
  uploadAvatar,
  useListAgents,
} from "@subscriber.dev/api-client/hooks";

import { useUnsavedChanges } from "~/hooks/useUnsavedChanges";
import { DashboardHeader } from "./DashboardHeader";
import { errorMessage } from "./errorMessage";
import { listCreateClass } from "./ListSearchHeader";
import { monoStack } from "./Marketing";
import { ProfileImage } from "./ProfileImage";

const secondary =
  "rounded-md border px-3 py-2 hover:bg-border/40 disabled:opacity-50";
const inputClass =
  "block w-full rounded-md border bg-background px-3 py-2 leading-5 font-normal outline-none focus:border-foreground/40 focus:ring-2 focus:ring-foreground/10 read-only:bg-foreground/[0.025] read-only:text-muted-foreground";
const tabs = [
  ["general", "General"],
  ["connected-apps", "Connected apps"],
] as const;
type Warning = (message: string) => void;

export default function AccountSettings({
  user,
  connected,
  search,
  profile,
  failed,
  retry,
  guardLink,
  onLeaveWarning,
}: {
  user: string;
  connected: boolean;
  search: string;
  profile?: UserResponseDto;
  failed: boolean;
  retry: () => void;
  guardLink: (event: { preventDefault: () => void }) => void;
  onLeaveWarning: Warning;
}) {
  return (
    <div className="@container text-xs">
      <DashboardHeader title="Account settings" compact />
      <nav aria-label="Account settings" className="mb-7 flex gap-5 border-b">
        {tabs.map(([tab, label]) => {
          const active = connected === (tab === "connected-apps");
          return (
            <Link
              key={tab}
              href={"/account/" + tab + search}
              aria-current={active ? "page" : undefined}
              onNavigate={active ? undefined : guardLink}
              className={`border-b px-1 pb-3 font-medium ${active ? "border-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}
            >
              {label}
            </Link>
          );
        })}
      </nav>
      {connected ? (
        <ConnectedApps user={user} />
      ) : profile ? (
        <Profile
          user={user}
          profile={profile}
          onLeaveWarning={onLeaveWarning}
        />
      ) : (
        <Loading failed={failed} retry={retry} what="profile" />
      )}
    </div>
  );
}

function Loading({
  failed,
  retry,
  what,
}: {
  failed: boolean;
  retry: () => void;
  what: string;
}) {
  return failed ? (
    <p role="alert">
      Couldn’t load your {what}.{" "}
      <button className="underline" onClick={retry}>
        Retry
      </button>
    </p>
  ) : (
    <div
      aria-label={`Loading ${what}`}
      className="h-36 rounded-md bg-foreground/5 motion-safe:animate-pulse"
    />
  );
}

function Profile({
  user,
  profile,
  onLeaveWarning,
}: {
  user: string;
  profile: UserResponseDto;
  onLeaveWarning: Warning;
}) {
  const client = useQueryClient();
  const picker = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<string>();
  const [photo, setPhoto] = useState<{ file: File; preview: string } | null>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const name = draft ?? profile.name ?? "";
  const changed =
    draft !== undefined && name.trim() !== (profile.name ?? "").trim();
  const image = photo === undefined ? profile.image : photo?.preview;
  const dirty = changed || photo !== undefined;
  const valid = !changed || !!name.trim();
  const warning = saving
    ? "Your profile is still saving. Leave anyway?"
    : dirty
      ? "Discard unsaved profile changes?"
      : "";
  useUnsavedChanges(!!warning, warning);
  useEffect(() => {
    onLeaveWarning(warning);
    return () => onLeaveWarning("");
  }, [warning, onLeaveWarning]);
  useEffect(
    () => () => {
      if (photo) URL.revokeObjectURL(photo.preview);
    },
    [photo],
  );

  function reset() {
    setDraft(undefined);
    setPhoto(undefined);
    setError("");
    setSaved(false);
  }
  function choose(file: File) {
    setSaved(false);
    if (
      !["image/png", "image/jpeg", "image/webp", "image/gif"].includes(
        file.type,
      ) ||
      file.size > 5 * 1024 * 1024
    ) {
      setPhoto(undefined);
      setError("Choose a PNG, JPEG, GIF or WebP image up to 5 MB.");
      return;
    }
    setError("");
    setPhoto({ file, preview: URL.createObjectURL(file) });
  }

  async function save() {
    if (saving || !dirty || !valid) return;
    setSaving(true);
    setError("");
    try {
      const changes: UpdateUserDto = {};
      if (changed) changes.name = name.trim();
      if (photo === null) changes.image = null;
      const result = photo
        ? await uploadAvatar({ file: photo.file, name: changes.name })
        : await updateCurrentUser(changes);
      if (result.status !== 200 && result.status !== 201) {
        setError("Couldn’t save your profile. Try again.");
        return;
      }
      const { data } = result;
      if (
        data.publicId !== profile.publicId ||
        (changed && data.name !== changes.name) ||
        (photo && !data.image) ||
        (photo === null && data.image !== null)
      ) {
        setError("Some changes weren’t saved. Try again.");
        return;
      }
      const queryKey = ["account", user, "profile"];
      await client.cancelQueries({ queryKey });
      client.setQueryData<getCurrentUserResponse>(
        queryKey,
        (prev) => prev && { ...prev, data: { ...prev.data, ...data } },
      );
      reset();
      setSaved(true);
    } catch (e) {
      setError(errorMessage(e, "Couldn’t save your profile. Try again."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
      className="space-y-6 pb-8"
    >
      <section className="grid gap-5 border-b pb-7 @2xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] @2xl:gap-12">
        <h2 className="text-sm font-medium">Profile</h2>
        <div className="min-w-0 space-y-5">
          <div className="flex flex-wrap items-center gap-3">
            <ProfileImage image={image} email={profile.email} size={48} />
            <input
              ref={picker}
              type="file"
              hidden
              aria-label="Profile picture"
              accept="image/png,image/jpeg,image/webp,image/gif"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) choose(file);
              }}
            />
            <button
              type="button"
              className={secondary}
              disabled={saving}
              onClick={() => picker.current?.click()}
            >
              {image ? "Change picture" : "Upload picture"}
            </button>
            {image && (
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  setPhoto(profile.image ? null : undefined);
                  setError("");
                  setSaved(false);
                }}
                className="py-2 text-muted-foreground hover:text-foreground"
              >
                Remove
              </button>
            )}
          </div>
          <label className="grid gap-2 font-medium">
            Name
            <input
              className={inputClass}
              autoComplete="name"
              maxLength={255}
              disabled={saving}
              value={name}
              onChange={(event) => {
                setDraft(event.target.value);
                setError("");
                setSaved(false);
              }}
            />
          </label>
          {!valid && (
            <p role="alert" className="text-red-600 dark:text-red-400">
              Enter your name.
            </p>
          )}
          <label className="grid gap-2 font-medium">
            Email
            <input className={inputClass} readOnly value={profile.email} />
          </label>
        </div>
      </section>
      <div className="flex flex-wrap items-center justify-end gap-3">
        {error && (
          <p role="alert" className="mr-auto text-red-600 dark:text-red-400">
            {error}
          </p>
        )}
        {saved && (
          <span role="status" className="text-muted-foreground">
            Changes saved
          </span>
        )}
        {dirty && (
          <button
            type="button"
            className={secondary}
            disabled={saving}
            onClick={reset}
          >
            Cancel
          </button>
        )}
        <button
          type="submit"
          disabled={!dirty || !valid || saving}
          className={listCreateClass}
        >
          {saving ? "Saving…" : "Save changes"}
        </button>
      </div>
    </form>
  );
}

function ConnectedApps({ user }: { user: string }) {
  const client = useQueryClient();
  const queryKey = ["account", user, "apps"];
  const query = useListAgents({ query: { queryKey, retry: false } });
  const [selected, setSelected] = useState<AgentResponseDto>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const apps = query.data?.data;
  function label(app: AgentResponseDto) {
    const name = app.name?.trim();
    if (!name) return app.clientId;
    return apps?.some(
      (row) => row.clientId !== app.clientId && row.name?.trim() === name,
    )
      ? `${name} · ${app.clientId}`
      : name;
  }
  async function revoke(app: AgentResponseDto) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await disconnectAgent(encodeURIComponent(app.clientId));
      if (result.status !== 204) {
        setError("Couldn’t revoke access. Try again.");
        return;
      }
      await client.cancelQueries({ queryKey });
      client.setQueryData<listAgentsResponse>(
        queryKey,
        (prev) =>
          prev && {
            ...prev,
            data: prev.data.filter((row) => row.clientId !== app.clientId),
          },
      );
      setSelected(undefined);
      setNotice(`Access revoked for ${label(app)}.`);
    } catch (e) {
      if (
        e &&
        typeof e === "object" &&
        "statusCode" in e &&
        e.statusCode === 404
      ) {
        setSelected(undefined);
        setNotice("This app is no longer connected.");
      } else setError(errorMessage(e, "Couldn’t revoke access. Try again."));
    } finally {
      setBusy(false);
      void client.invalidateQueries({ queryKey });
    }
  }
  return (
    <section className="space-y-4 pb-8">
      <h2 className="text-sm font-medium">Connected apps</h2>
      {notice && (
        <p role="status" className="break-words text-muted-foreground">
          {notice}
        </p>
      )}
      {!apps ? (
        <Loading
          failed={query.isError}
          retry={() => void query.refetch()}
          what="connected apps"
        />
      ) : apps.length === 0 ? (
        <div className="grid justify-items-center gap-3 rounded-lg border py-12 text-muted-foreground">
          <TbPlug size={20} aria-hidden />
          No connected apps
        </div>
      ) : (
        <ul className="divide-y rounded-lg border">
          {apps.map((app) => (
            <li
              key={app.clientId}
              className="flex items-center gap-3 px-4 py-3"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium" title={label(app)}>
                  {label(app)}
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Connected{" "}
                  <time dateTime={app.connectedAt}>
                    {new Date(app.connectedAt).toLocaleDateString("en-GB", {
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                    })}
                  </time>
                </p>
              </div>
              <button
                className={secondary + " shrink-0"}
                onClick={() => {
                  setNotice("");
                  setError("");
                  setSelected(app);
                }}
              >
                Revoke access
              </button>
            </li>
          ))}
        </ul>
      )}
      {selected && (
        <Dialog
          open
          onClose={() => {
            if (!busy) setSelected(undefined);
          }}
          className="fixed inset-0 z-50"
        >
          <div className="fixed inset-0 bg-black/40" aria-hidden />
          <div className="fixed inset-0 grid place-items-center overflow-y-auto p-4">
            <DialogPanel
              style={{ fontFamily: monoStack }}
              className="w-full max-w-[26rem] space-y-4 rounded-lg border bg-background p-5 text-xs text-foreground shadow-lg"
            >
              <DialogTitle className="text-sm font-semibold">
                Revoke access?
              </DialogTitle>
              <p className="leading-5 break-words">
                <strong>{label(selected)}</strong> will lose access to your
                account across all workspaces. You can reconnect it later.
              </p>
              {error && (
                <p role="alert" className="text-red-600 dark:text-red-400">
                  {error}
                </p>
              )}
              <div className="flex justify-end gap-2">
                <button
                  data-autofocus
                  className={secondary}
                  disabled={busy}
                  onClick={() => setSelected(undefined)}
                >
                  Cancel
                </button>
                <button
                  className="rounded-md bg-red-700 px-3 py-2 text-white enabled:hover:bg-red-800 disabled:opacity-50"
                  disabled={busy}
                  onClick={() => void revoke(selected)}
                >
                  {busy ? "Revoking…" : "Revoke access"}
                </button>
              </div>
            </DialogPanel>
          </div>
        </Dialog>
      )}
    </section>
  );
}
