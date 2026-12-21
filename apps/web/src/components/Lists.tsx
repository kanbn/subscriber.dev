import Link from "next/link";
import {
  Dialog,
  DialogPanel,
  DialogTitle,
  Menu,
  MenuButton,
  MenuItem,
  MenuItems,
} from "@headlessui/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { env } from "next-runtime-env";
import { useState } from "react";
import { TbDots, TbPlus } from "react-icons/tb";

import type { ListsDtoListsItem as List } from "@subscriber.dev/api-client/hooks";
import {
  archiveList,
  createList,
  getLists,
  getListSubscriptions,
  listSubscribers,
  setListSubscription,
  updateList,
} from "@subscriber.dev/api-client/hooks";

import { errorMessage } from "./errorMessage";
import { listCreateClass } from "./ListSearchHeader";
import { monoStack } from "./Marketing";
import { menuContentClass, menuItemClass } from "./menuStyles";

interface Scope {
  user: string;
  environment: string;
}
const request = (environment: string) => ({
  headers: { "x-environment-id": environment },
});
const control = "w-full rounded-md border bg-background px-3 py-2 text-xs";
const key = ({ user, environment }: Scope) => [
  "dashboard",
  user,
  environment,
  "lists",
];
export function useLists(scope: Scope) {
  return useQuery({
    queryKey: key(scope),
    enabled: !!scope.environment,
    queryFn: async ({ signal }) =>
      (await getLists({ ...request(scope.environment), signal })).data.lists,
  });
}

export function ListPicker(
  props: Scope & {
    value?: string;
    change: (id?: string) => void;
    empty: string;
    disabled?: boolean;
  },
) {
  const lists = useLists(props);
  if (lists.isError)
    return (
      <span className="text-xs">
        Lists unavailable.{" "}
        <button
          type="button"
          className="underline"
          onClick={() => void lists.refetch()}
        >
          Retry
        </button>
      </span>
    );
  if (!props.value && !lists.data?.length) return null;
  return (
    <label className="grid min-w-0 gap-2 text-xs">
      List
      <select
        className={control}
        disabled={props.disabled === true || lists.isPending}
        value={props.value ?? ""}
        onChange={(e) =>
          props.change(e.target.value === "" ? undefined : e.target.value)
        }
      >
        <option value="">{props.empty}</option>
        {props.value &&
          !lists.data?.some((l) => l.publicId === props.value) && (
            <option disabled value={props.value}>
              Unavailable list
            </option>
          )}
        {lists.data?.map((l) => (
          <option key={l.publicId} value={l.publicId}>
            {l.name}
          </option>
        ))}
      </select>
    </label>
  );
}

export function SubscriberLists(props: Scope & { subscriberId: string }) {
  const { environment, subscriberId } = props;
  const cache = useQueryClient();
  const query = useQuery({
    queryKey: [...key(props), "subscriptions", subscriberId],
    queryFn: async ({ signal }) =>
      (
        await getListSubscriptions(subscriberId, {
          ...request(environment),
          signal,
        })
      ).data,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function change(
    listId: string,
    name: string,
    subscribed: boolean,
    revision: string | null,
  ) {
    if (
      !window.confirm(
        subscribed
          ? "Confirm you have fresh permission to subscribe this person to “" +
              name +
              "”."
          : "Unsubscribe this person from “" + name + "”?",
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      await setListSubscription(
        listId,
        {
          subscriberId,
          subscribed,
          channel: "email",
          revision: revision ?? undefined,
        },
        request(environment),
      );
    } catch (e) {
      setError(errorMessage(e, "Couldn’t change subscription."));
    } finally {
      await Promise.all([
        cache.invalidateQueries({ queryKey: key(props) }),
        cache.invalidateQueries({
          queryKey: ["dashboard", props.user, environment, "subscribers"],
        }),
      ]);
      setBusy(false);
    }
  }
  if (query.isError)
    return (
      <button type="button" onClick={() => void query.refetch()}>
        Couldn’t load lists. Retry
      </button>
    );
  if (!query.data || (!query.data.lists.length && !query.data.history.length))
    return null;
  return (
    <section className="mt-1 grid gap-2 border-t pt-4">
      <h3>Lists</h3>
      {query.data.lists.map((l) => (
        <div
          className="flex items-center justify-between gap-2"
          key={l.publicId}
        >
          <span className="min-w-0 truncate" title={l.name}>
            {l.name}
          </span>
          <select
            aria-label={l.name + " email subscription"}
            className="rounded border bg-background p-1.5 text-[11px]"
            disabled={busy}
            value={l.subscribed === null ? "" : String(l.subscribed)}
            onChange={(e) =>
              void change(
                l.publicId,
                l.name,
                e.target.value === "true",
                l.revision,
              )
            }
          >
            <option value="" disabled>
              No membership
            </option>
            <option value="true">Subscribed</option>
            <option value="false">Unsubscribed</option>
          </select>
        </div>
      ))}
      <p className="text-[11px] text-muted-foreground">
        List changes save immediately. Global email opt-outs always apply.
      </p>
      {error && <p role="alert">{error}</p>}
      {!!query.data.history.length && (
        <details>
          <summary className="cursor-pointer text-muted-foreground">
            Recent list activity
          </summary>
          {query.data.history.map((h, i) => (
            <p className="mt-2 text-[11px]" key={i}>
              {h.subscribed ? "Subscribed to " : "Unsubscribed from "}
              {h.name} · {h.source} · {new Date(h.createdAt).toLocaleString()}
            </p>
          ))}
        </details>
      )}
    </section>
  );
}
type Panel =
  { kind: "create" } | { kind: "edit" | "archive" | "add"; list: List };
export function ListsPanel(
  props: Scope & {
    search: string;
    href: string;
    onOpen: () => void;
    detail?: List;
  },
) {
  const { environment, search, href, onOpen, detail } = props;
  const lists = useLists(props);
  const cache = useQueryClient();
  const [panel, setPanel] = useState<Panel>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [contact, setContact] = useState("");
  const [notice, setNotice] = useState("");
  function show(next?: Panel) {
    setPanel(next);
    setError("");
    setContact("");
    setNotice("");
  }
  async function save(form: HTMLFormElement) {
    if (!panel || busy) return;
    const data = new FormData(form);
    const value = (key: string) => {
      const raw = data.get(key);
      return typeof raw === "string" ? raw.trim() : "";
    };
    const fields = {
      name: value("name"),
      description: value("description"),
      visible: data.has("visible"),
    };
    const options = request(environment);
    setBusy(true);
    setError("");
    try {
      switch (panel.kind) {
        case "create":
          await createList(fields, options);
          break;
        case "edit":
          await updateList(panel.list.publicId, fields, options);
          break;
        case "archive":
          await archiveList(panel.list.publicId, options);
          break;
        case "add": {
          const { data } = await listSubscribers(
            { email: contact.trim(), limit: 1 },
            options,
          );
          const person = data?.subscribers[0];
          if (!person) {
            setError("Add this email to Subscribers first.");
            return;
          }
          await setListSubscription(
            panel.list.publicId,
            {
              subscriberId: person.publicId,
              subscribed: true,
              channel: "email",
            },
            options,
          );
          break;
        }
      }
      await Promise.all([
        cache.invalidateQueries({ queryKey: key(props) }),
        cache.invalidateQueries({
          queryKey: ["dashboard", props.user, environment, "subscribers"],
        }),
      ]);
      show();
      if (panel.kind === "add")
        setNotice("Subscription saved. Global email opt-outs still apply.");
    } catch (e) {
      setError(errorMessage(e, "Couldn’t save this change."));
    } finally {
      setBusy(false);
    }
  }
  const edit = panel?.kind === "edit" ? panel.list : undefined;
  async function download(list: List) {
    setNotice("Preparing export…");
    try {
      const response = await fetch(
        (env("NEXT_PUBLIC_API_BASE_URL") ?? "") +
          "/lists/" +
          encodeURIComponent(list.publicId) +
          "/export",
        { credentials: "include", ...request(environment) },
      );
      if (!response.ok) throw new Error();
      const a = document.createElement("a");
      a.href = URL.createObjectURL(await response.blob());
      a.download = list.name + ".csv";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      setNotice("");
    } catch {
      setNotice("Couldn’t download this list. Try again.");
    }
  }
  const items = lists.data?.filter((l) =>
    l.name.toLowerCase().includes(search.toLowerCase()),
  );
  const title =
    panel?.kind === "edit"
      ? "Edit list"
      : panel?.kind === "archive"
        ? "Archive list"
        : panel?.kind === "add"
          ? "Add subscriber"
          : "Create list";
  return (
    <section className="mb-5 space-y-4 text-xs">
      <div className="flex items-center justify-between gap-2">
        <h2 className="truncate text-sm font-medium">
          {detail?.name ?? "Lists"}
        </h2>
        <button
          className={listCreateClass + " flex items-center gap-1.5"}
          onClick={() =>
            show(detail ? { kind: "add", list: detail } : { kind: "create" })
          }
        >
          <TbPlus size={14} />
          {detail ? "Add subscriber" : "Create list"}
        </button>
      </div>
      {notice && <p role="status">{notice}</p>}
      {lists.isError ? (
        <button onClick={() => void lists.refetch()}>
          Couldn’t load lists. Retry
        </button>
      ) : detail ? (
        <p className="text-muted-foreground">
          {detail.subscribed.toLocaleString()} subscribed ·{" "}
          {detail.unsubscribed.toLocaleString()} unsubscribed
        </p>
      ) : !items ? (
        <p>Loading lists…</p>
      ) : !items.length ? (
        <p className="rounded-lg border p-8 text-center text-muted-foreground">
          {search
            ? "No matching lists"
            : "Create a list to manage subscriptions to a newsletter or topic."}
        </p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {items.map((l) => (
            <li className="flex items-center gap-3 px-4 py-3" key={l.publicId}>
              <Link
                href={href + "/" + encodeURIComponent(l.publicId)}
                onClick={onOpen}
                className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2 text-left"
              >
                <span className="min-w-0 flex-1 basis-40">
                  <span className="block truncate font-medium hover:underline">
                    {l.name}
                  </span>
                  <span className="mt-1 block truncate text-[11px] text-muted-foreground">
                    {l.visible ? "Public" : "Private"}
                    {l.description && " · " + l.description}
                  </span>
                </span>
                <span className="text-[11px] text-muted-foreground tabular-nums">
                  {l.subscribed.toLocaleString()} subscribed ·{" "}
                  {l.unsubscribed.toLocaleString()} unsubscribed
                </span>
              </Link>
              <Menu>
                <MenuButton
                  className="rounded p-2 hover:bg-border/50"
                  aria-label={"Actions for " + l.name}
                >
                  <TbDots size={16} />
                </MenuButton>
                <MenuItems
                  style={{ fontFamily: monoStack }}
                  anchor="bottom end"
                  className={menuContentClass + " [--anchor-gap:4px]"}
                >
                  <MenuItem>
                    <button
                      className={menuItemClass}
                      onClick={() => show({ kind: "edit", list: l })}
                    >
                      Edit list
                    </button>
                  </MenuItem>
                  <MenuItem>
                    <button
                      className={menuItemClass}
                      onClick={() =>
                        void navigator.clipboard.writeText(l.publicId).then(
                          () => setNotice("List ID copied."),
                          () => setNotice(l.publicId),
                        )
                      }
                    >
                      Copy list ID
                    </button>
                  </MenuItem>
                  <MenuItem>
                    <button
                      className={menuItemClass}
                      onClick={() => void download(l)}
                    >
                      Export CSV
                    </button>
                  </MenuItem>
                  <MenuItem>
                    <button
                      className={menuItemClass}
                      onClick={() => show({ kind: "archive", list: l })}
                    >
                      Archive list
                    </button>
                  </MenuItem>
                </MenuItems>
              </Menu>
            </li>
          ))}
        </ul>
      )}
      {panel && (
        <Dialog
          open
          onClose={() => {
            if (!busy) show();
          }}
          className="relative z-100"
        >
          <div className="fixed inset-0 bg-black/30" aria-hidden />
          <div className="fixed inset-0 flex items-center justify-center p-4">
            <DialogPanel
              style={{ fontFamily: monoStack }}
              className="w-full max-w-sm rounded-xl border bg-background p-5 text-xs shadow-xl"
            >
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void save(e.currentTarget);
                }}
                className="space-y-4"
              >
                <DialogTitle className="text-sm font-medium">
                  {title}
                </DialogTitle>
                {panel.kind === "archive" ? (
                  <p>
                    Archive {panel.list.name}? Emails targeting this list will
                    stop, including queued emails. Subscription history will be
                    retained.
                  </p>
                ) : panel.kind === "add" ? (
                  <>
                    <label className="grid gap-2">
                      Existing subscriber email
                      <input
                        data-autofocus
                        required
                        type="email"
                        value={contact}
                        onChange={(e) => setContact(e.target.value)}
                        className={control}
                      />
                    </label>
                    <label className="flex items-start gap-2">
                      <input type="checkbox" required />I have permission to
                      subscribe this person to {panel.list.name}.
                    </label>
                  </>
                ) : (
                  <>
                    <label className="grid gap-2">
                      Name
                      <input
                        required
                        data-autofocus
                        maxLength={100}
                        name="name"
                        defaultValue={edit?.name}
                        placeholder="Newsletter"
                        className={control}
                      />
                    </label>
                    <label className="grid gap-2">
                      Description (optional)
                      <textarea
                        maxLength={500}
                        name="description"
                        defaultValue={edit?.description}
                        className={control}
                      />
                    </label>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        name="visible"
                        defaultChecked={edit?.visible ?? true}
                      />
                      Show in subscriber preferences
                    </label>
                  </>
                )}
                {error && <p role="alert">{error}</p>}
                <div className="flex justify-end gap-3">
                  <button type="button" disabled={busy} onClick={() => show()}>
                    Cancel
                  </button>
                  <button disabled={busy} className={listCreateClass}>
                    {busy ? "Saving…" : title}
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
