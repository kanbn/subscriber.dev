import {
  Dialog,
  DialogPanel,
  DialogTitle,
  Menu,
  MenuButton,
  MenuItem,
  MenuItems,
} from "@headlessui/react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { TbDots, TbMail, TbPlus } from "react-icons/tb";

import type {
  TeamDtoMembersItem,
  WorkspaceDto,
} from "@subscriber.dev/api-client/hooks";
import {
  cancelWorkspaceInvitation,
  changeWorkspaceMember,
  getWorkspaceTeam,
  inviteWorkspaceMember,
  resendWorkspaceInvitation,
} from "@subscriber.dev/api-client/hooks";

import { errorMessage } from "./errorMessage";
import { listCreateClass } from "./ListSearchHeader";
import { monoStack } from "./Marketing";
import { menuContentClass, menuItemClass } from "./menuStyles";

type Action =
  | { type: "invite" }
  | { type: "cancel"; email: string; id: string }
  | { type: "admin" | "member" | "remove"; person: TeamDtoMembersItem };
function label(action: Action) {
  switch (action.type) {
    case "invite":
      return "Invite member";
    case "cancel":
      return "Cancel invitation";
    case "remove":
      return action.person.self ? "Leave workspace" : "Remove member";
    case "admin":
      return "Make admin";
    case "member":
      return "Make member";
  }
}
function Actions({
  email,
  items,
  busy,
}: {
  email: string;
  items: [string, () => void][];
  busy: boolean;
}) {
  return (
    <Menu>
      <MenuButton
        disabled={busy}
        aria-label={"Actions for " + email}
        className="rounded p-1.5 hover:bg-foreground/5"
      >
        <TbDots size={16} />
      </MenuButton>
      <MenuItems
        anchor="bottom end"
        className={menuContentClass + " [--anchor-gap:4px]"}
      >
        {items.map(([name, run]) => (
          <MenuItem key={name}>
            <button className={menuItemClass} onClick={run}>
              {name}
            </button>
          </MenuItem>
        ))}
      </MenuItems>
    </Menu>
  );
}

export default function TeamMembers({
  workspace,
  user,
}: {
  workspace: WorkspaceDto;
  user: string;
}) {
  const id = workspace.publicId;
  const query = useQuery({
    queryKey: ["dashboard", user, id, "team"],
    queryFn: async ({ signal }) =>
      (await getWorkspaceTeam(id, { signal })).data,
    gcTime: 0,
  });
  const [action, setAction] = useState<Action>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  function open(next?: Action) {
    setAction(next);
    setError("");
    setNotice("");
  }
  async function run(task: () => Promise<string>) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const message = await task();
      setAction(undefined);
      setNotice(message);
    } catch (err) {
      setError(errorMessage(err, "Couldn’t update the team."));
    } finally {
      await query.refetch();
      setBusy(false);
    }
  }
  async function send(input: { email: string } | { resend: string }) {
    const { data } =
      "email" in input
        ? await inviteWorkspaceMember(id, input)
        : await resendWorkspaceInvitation(id, input.resend);
    return data.sent
      ? "Invitation sent."
      : "Email delivery failed. Copy the invitation link from the pending list to share it directly.";
  }
  async function submit(change: Action, email: string) {
    if (change.type === "invite") return send({ email });
    if (change.type === "cancel") {
      await cancelWorkspaceInvitation(id, change.id);
      return "Invitation cancelled.";
    }
    await changeWorkspaceMember(id, change.person.publicId, {
      action: change.type,
    });
    if (change.person.self)
      window.location.assign(
        change.type === "remove" ? "/overview" : window.location.href,
      );
    return change.type === "remove" ? "Member removed." : "Role updated.";
  }
  async function copy(invite: string) {
    const url = window.location.origin + "/invite/" + invite;
    setError("");
    try {
      await navigator.clipboard.writeText(url);
      setNotice("Invitation link copied.");
    } catch {
      setNotice(url);
    }
  }
  const team = query.data;
  if (query.isError)
    return (
      <p className="text-xs">
        Couldn’t load members.{" "}
        <button className="underline" onClick={() => void query.refetch()}>
          Retry
        </button>
      </p>
    );
  if (!team)
    return <p className="text-xs text-muted-foreground">Loading members…</p>;
  const sole = team.members.filter((p) => p.role === "admin").length === 1;
  const row = "flex items-center gap-3 px-4 py-3";
  const avatar =
    "grid size-8 shrink-0 place-items-center rounded-full bg-foreground/5 text-muted-foreground";
  return (
    <section className="space-y-4 text-xs">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-medium">Members</h2>
        {team.admin && (
          <button
            className={listCreateClass + " flex items-center gap-1.5"}
            onClick={() => open({ type: "invite" })}
            disabled={busy}
          >
            <TbPlus size={14} />
            Invite member
          </button>
        )}
      </div>
      {notice && (
        <p role="status" className="break-all text-muted-foreground select-all">
          {notice}
        </p>
      )}
      {error && !action && <p role="alert">{error}</p>}
      <ul className="divide-y rounded-lg border">
        {team.members.map((p) => {
          const displayName = p.name?.trim() ? p.name.trim() : p.email;
          const items: [string, () => void][] = [];
          if (!(sole && p.role === "admin")) {
            if (team.admin) {
              const role: Action = {
                type: p.role === "admin" ? "member" : "admin",
                person: p,
              };
              items.push([label(role), () => open(role)]);
            }
            if (team.admin || p.self) {
              const remove: Action = { type: "remove", person: p };
              items.push([label(remove), () => open(remove)]);
            }
          }
          return (
            <li className={row} key={p.publicId}>
              <span className={avatar} aria-hidden>
                {displayName.slice(0, 1).toUpperCase()}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex gap-2">
                  <span className="truncate font-medium" title={displayName}>
                    {displayName}
                  </span>
                  {p.self && <span className="text-muted-foreground">You</span>}
                </div>
                {displayName !== p.email && (
                  <div
                    className="mt-1 truncate text-[11px] text-muted-foreground"
                    title={p.email}
                  >
                    {p.email}
                  </div>
                )}
              </div>
              <span className="text-muted-foreground capitalize">{p.role}</span>
              {items.length ? (
                <Actions email={p.email} busy={busy} items={items} />
              ) : (
                <span className="w-7" />
              )}
            </li>
          );
        })}
      </ul>
      {team.invitations.length > 0 && (
        <>
          <h3 className="pt-4 font-medium">Pending invitations</h3>
          <ul className="divide-y rounded-lg border">
            {team.invitations.map((inv) => (
              <li className={row} key={inv.publicId}>
                <span className={avatar}>
                  <TbMail size={15} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate" title={inv.email}>
                    {inv.email}
                  </p>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    Expires{" "}
                    {new Date(inv.expiresAt).toLocaleDateString(undefined, {
                      month: "short",
                      day: "numeric",
                    })}
                  </p>
                </div>
                <Actions
                  busy={busy}
                  email={inv.email}
                  items={[
                    ["Copy invitation link", () => void copy(inv.publicId)],
                    [
                      "Resend invitation",
                      () => void run(() => send({ resend: inv.publicId })),
                    ],
                    [
                      "Cancel invitation",
                      () =>
                        open({
                          type: "cancel",
                          email: inv.email,
                          id: inv.publicId,
                        }),
                    ],
                  ]}
                />
              </li>
            ))}
          </ul>
        </>
      )}
      {action && (
        <Dialog
          open
          onClose={() => {
            if (!busy) open();
          }}
          className="relative z-100"
        >
          <div className="fixed inset-0 bg-black/30" aria-hidden />
          <div className="fixed inset-0 flex items-center justify-center p-4">
            <DialogPanel
              style={{ fontFamily: monoStack }}
              className="w-full max-w-sm rounded-xl border bg-background p-5 text-xs text-foreground shadow-xl"
            >
              <form
                className="space-y-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  const value = new FormData(e.currentTarget).get("email");
                  const email = typeof value === "string" ? value.trim() : "";
                  void run(() => submit(action, email));
                }}
              >
                <DialogTitle className="text-sm font-medium">
                  {label(action)}
                </DialogTitle>
                {action.type === "invite" ? (
                  <>
                    <label className="block">
                      Email address
                      <input
                        data-autofocus
                        name="email"
                        type="email"
                        required
                        maxLength={255}
                        placeholder="name@example.com"
                        className="mt-2 w-full rounded-md border bg-transparent px-3 py-2"
                        disabled={busy}
                      />
                    </label>
                    <p className="leading-5 text-muted-foreground">
                      Members can access all environments in {workspace.name}.
                      The invitation expires in seven days.
                    </p>
                  </>
                ) : (
                  <p className="leading-5 break-words text-muted-foreground">
                    {action.type === "cancel" ? (
                      "The invitation link for " +
                      action.email +
                      " will stop working."
                    ) : action.type === "admin" ? (
                      action.person.email +
                      " will be able to manage members, billing and API keys, and delete this workspace."
                    ) : (
                      <>
                        {action.person.email} will lose{" "}
                        {action.type === "member"
                          ? "admin access"
                          : "access to " + workspace.name}
                        .
                        {action.person.role === "admin" &&
                          " Their pending invitations will be cancelled."}
                        {action.type === "remove" &&
                          " Existing API keys will keep working."}
                      </>
                    )}
                  </p>
                )}
                {error && <p role="alert">{error}</p>}
                <div className="flex justify-end gap-3">
                  <button type="button" disabled={busy} onClick={() => open()}>
                    Back
                  </button>
                  <button className={listCreateClass} disabled={busy}>
                    {busy
                      ? "Working…"
                      : action.type === "invite"
                        ? "Send invitation"
                        : label(action)}
                  </button>
                </div>
              </form>
            </DialogPanel>
          </div>
        </Dialog>
      )}
    </section>
  );
}
