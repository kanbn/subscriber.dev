import { Dialog, DialogPanel, DialogTitle } from "@headlessui/react";
import { env } from "next-runtime-env";
import { useMemo, useRef, useState } from "react";
import { TbUpload } from "react-icons/tb";

import type {
  ImportActionDto,
  ImportHistoryDtoImportsItem as Item,
} from "@subscriber.dev/api-client/hooks";
import type { CsvFile } from "@subscriber.dev/shared/subscriberCsv";
import {
  changeSubscriberImport,
  reserveSubscriberImport,
} from "@subscriber.dev/api-client/hooks";
import {
  csvFields,
  mapColumns,
  mappingIssues,
  maxCsvBytes,
} from "@subscriber.dev/shared/subscriberCsv";

import { useUnsavedChanges } from "~/hooks/useUnsavedChanges";
import { DashboardSelect } from "./DashboardSelect";
import { ListPicker, useLists } from "./Lists";
import { listCreateClass } from "./ListSearchHeader";
import { monoStack } from "./Marketing";
import { parseSubscriberFile } from "./parseSubscriberFile";

const format = (n: number) => n.toLocaleString("en-US");
const secondary =
  "shrink-0 rounded-md border px-3 py-2 hover:bg-border/40 disabled:opacity-50";
function status(item: Item) {
  const valid = item.total - item.invalid;
  switch (item.status) {
    case "checking":
      return format(item.total) + " rows checked";
    case "uploading":
      return "Waiting for upload";
    case "ready":
      return (
        format(item.created) +
        " new · " +
        format(valid - item.created) +
        " existing"
      );
    case "importing":
      return format(item.processed) + " of " + format(valid) + " imported";
    case "completed":
      return format(item.processed) + " imported";
    default:
      return (
        item.status.charAt(0).toUpperCase() +
        item.status.slice(1) +
        " · " +
        format(item.processed) +
        " imported"
      );
  }
}

export default function SubscriberImport({
  user,
  initialList,
  environment,
  history,
  unavailable,
  reload,
  onClose,
}: {
  environment: string;
  user: string;
  initialList?: string;
  history?: Item[];
  unavailable: boolean;
  reload: () => Promise<void>;
  onClose: () => void;
}) {
  const [listId, setListId] = useState(initialList);
  const lists = useLists({ environment, user });
  const [confirmed, setConfirmed] = useState<string>();
  const [openedAt] = useState(() => Date.now());
  const picker = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState<File>();
  const [file, setFile] = useState<CsvFile>();
  const [error, setError] = useState("");
  const transfer = useRef<XMLHttpRequest | null>(null);
  const [percent, setPercent] = useState<number>();
  const [pending, setPending] = useState("");
  const busy = !!pending;
  const active = history?.find((item) =>
    ["checking", "uploading", "ready", "importing"].includes(item.status),
  );
  const issues = useMemo(() => {
    if (!file) return [];
    if (file.fields.includes("listStatus") && !listId)
      return ["Choose a list for the List status column."];
    return mappingIssues(file);
  }, [file, listId]);
  const request = { headers: { "x-environment-id": environment } };
  useUnsavedChanges(
    pending === "Uploading…",
    "The CSV is still uploading. Leave this page?",
  );
  async function choose(input: File) {
    setFile(undefined);
    setError("");
    if (input.size > maxCsvBytes) {
      setError("Choose a CSV up to 250 MB.");
      return;
    }
    setPending("Reading…");
    try {
      // Only read a bounded preview. The worker checks every row after upload.
      const text = new TextDecoder("utf-8", { fatal: true }).decode(
        await input.slice(0, 4 * 1024 * 1024).arrayBuffer(),
        { stream: true },
      );
      setFile(mapColumns(parseSubscriberFile(text)));
      setSource(input);
    } catch (e) {
      setError(
        e instanceof Error && !(e instanceof TypeError)
          ? e.message
          : "Choose a UTF-8 CSV file.",
      );
    } finally {
      setPending("");
    }
  }
  async function upload() {
    if (!source || !file || issues.length || busy) return;
    setPending("Uploading…");
    setError("");
    let reserved: string | undefined;
    let uploaded = false;
    try {
      const { data } = await reserveSubscriberImport(
        {
          listId,
          filename: source.name,
          size: source.size,
          fields: file.fields,
        },
        request,
      );
      reserved = data.publicId;
      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        transfer.current = xhr;
        xhr.open("PUT", data.uploadUrl);
        xhr.upload.onprogress = (event) =>
          setPercent(Math.floor((100 * event.loaded) / source.size));
        xhr.onload = () =>
          xhr.status >= 200 && xhr.status < 300
            ? resolve()
            : reject(new Error("Upload failed"));
        xhr.onerror = () => reject(new Error("Upload failed"));
        xhr.onabort = () =>
          reject(new DOMException("Upload cancelled", "AbortError"));
        setPercent(0);
        xhr.send(source);
      });
      transfer.current = null;
      setPercent(undefined);
      uploaded = true;
      await changeSubscriberImport(reserved, { action: "check" }, request);
      setFile(undefined);
      setSource(undefined);
    } catch (cause) {
      transfer.current = null;
      setPercent(undefined);
      if (reserved && !uploaded)
        await changeSubscriberImport(
          reserved,
          { action: "cancel" },
          request,
        ).catch(() => undefined);
      if (cause instanceof DOMException && cause.name === "AbortError") return;
      if (
        !reserved &&
        typeof cause === "object" &&
        cause &&
        "statusCode" in cause &&
        cause.statusCode === 503
      ) {
        setError(
          "CSV imports need private storage. Ask your administrator to configure the imports bucket.",
        );
        return;
      }
      setError(
        uploaded
          ? "Couldn’t confirm the upload. Check its status before retrying."
          : "Couldn’t upload the CSV. Check the file and your connection, then try again.",
      );
    } finally {
      await reload();
      setPending("");
    }
  }
  async function change(item: Item, action: ImportActionDto["action"]) {
    if (busy) return;
    setPending("Saving…");
    setError("");
    try {
      await changeSubscriberImport(
        item.publicId,
        {
          action,
          confirmOptIn: action === "start" && confirmed === item.publicId,
        },
        request,
      );
    } catch {
      setError("Couldn’t update the import. Check its status and try again.");
    } finally {
      await reload();
      setPending("");
    }
  }
  async function download(item: Item) {
    setPending("Downloading…");
    setError("");
    try {
      const res = await fetch(
        (env("NEXT_PUBLIC_API_BASE_URL") ?? "") +
          "/subscriber-imports/" +
          encodeURIComponent(item.publicId) +
          "/errors",
        { credentials: "include", ...request },
      );
      if (!res.ok) throw new Error();
      const link = document.createElement("a");
      link.href = URL.createObjectURL(await res.blob());
      link.download = "import-errors.csv";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    } catch {
      setError("Couldn’t download errors. Reports expire after 24 hours.");
    } finally {
      setPending("");
    }
  }
  function failures(item: Item) {
    if (!item.invalid) return null;
    return (
      <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
        {format(item.invalid)} invalid
        {Date.parse(item.expiresAt) > openedAt && (
          <button
            className="underline"
            disabled={busy}
            onClick={() => void download(item)}
          >
            Download errors
          </button>
        )}
      </div>
    );
  }
  const previous = history?.filter((item) => item !== active);
  return (
    <Dialog
      open
      onClose={() => {
        if (!busy) onClose();
      }}
      className="fixed inset-0 z-50"
    >
      <div className="fixed inset-0 bg-black/40" aria-hidden />
      <div className="fixed inset-0 grid place-items-center overflow-y-auto p-4">
        <DialogPanel
          style={{ fontFamily: monoStack }}
          className="w-full max-w-lg min-w-0 space-y-4 rounded-lg border bg-background p-5 text-xs text-foreground shadow-lg"
        >
          <DialogTitle className="text-sm font-semibold">
            Import subscribers
          </DialogTitle>
          {unavailable ? (
            <p role="alert">
              Couldn’t load imports.{" "}
              <button className="underline" onClick={() => void reload()}>
                Retry
              </button>
            </p>
          ) : !history ? (
            <p>Loading imports…</p>
          ) : active ? (
            <div className="space-y-3 leading-5">
              <p className="truncate font-medium">{active.filename}</p>
              <p role="status">{status(active)}</p>
              {active.status === "importing" && (
                <progress
                  className="h-1.5 w-full accent-emerald-600"
                  value={active.processed}
                  max={active.total - active.invalid}
                />
              )}
              {failures(active)}
              {active.status === "ready" ? (
                <>
                  <p>
                    {format(active.optedIn)} new subscribers will be opted in.
                    Existing opt-outs are preserved.
                  </p>
                  {active.listId && (
                    <p>
                      Also add eligible contacts to{" "}
                      <strong>
                        {lists.data?.find((l) => l.publicId === active.listId)
                          ?.name ?? active.listId}
                      </strong>
                      . List opt-outs are preserved.
                    </p>
                  )}
                  {(active.optedIn > 0 || active.listId) && (
                    <label className="flex items-start gap-2 rounded-md border p-3">
                      <input
                        type="checkbox"
                        disabled={busy}
                        className="mt-1"
                        checked={confirmed === active.publicId}
                        onChange={(event) =>
                          setConfirmed(
                            event.target.checked ? active.publicId : undefined,
                          )
                        }
                      />
                      <span>
                        I have permission to send marketing emails to{" "}
                        {active.listId
                          ? "these contacts about this list"
                          : active.optedIn === 1
                            ? "this new contact"
                            : "all " + format(active.optedIn) + " new contacts"}
                        .
                      </span>
                    </label>
                  )}
                  {active.optOuts > 0 && (
                    <p>
                      {format(active.optOuts)} marked unsubscribed. Opting out
                      cancels pending workflow runs.
                    </p>
                  )}
                  <p className="text-muted-foreground">
                    Invalid rows will be skipped. Review by{" "}
                    {new Date(active.expiresAt).toLocaleString()}.
                  </p>
                </>
              ) : active.status === "uploading" ? (
                <p>
                  Keep the uploading tab open. Cancel an interrupted upload to
                  start again.
                </p>
              ) : (
                <p className="text-muted-foreground">
                  You can close this tab.{" "}
                  {active.status === "checking"
                    ? "Review the results here before importing."
                    : "Cancelling keeps completed batches."}
                </p>
              )}
            </div>
          ) : (
            <>
              <input
                hidden
                type="file"
                ref={picker}
                accept=".csv,text/csv"
                aria-label="CSV file"
                onChange={(event) => {
                  const input = event.target.files?.[0];
                  event.target.value = "";
                  if (input) void choose(input);
                }}
              />
              <ListPicker
                environment={environment}
                user={user}
                value={listId}
                change={setListId}
                empty="No list"
                disabled={busy}
              />
              {file ? (
                <>
                  <div className="flex items-center gap-3">
                    <span className="truncate">{source?.name}</span>
                    <button
                      disabled={busy}
                      className="ml-auto shrink-0 underline"
                      onClick={() => picker.current?.click()}
                    >
                      Change file
                    </button>
                  </div>
                  <fieldset
                    disabled={busy}
                    className="max-h-[40dvh] min-w-0 divide-y overflow-y-auto rounded-md border"
                  >
                    {file.headers.map((header, index) => (
                      <div
                        key={index}
                        className="grid grid-cols-[minmax(0,1fr)_minmax(9rem,1fr)] items-center gap-3 p-2.5"
                      >
                        <div className="min-w-0">
                          <div title={header} className="truncate font-medium">
                            {header}
                          </div>
                          <div className="mt-1 truncate text-muted-foreground">
                            {file.rows[0]?.[index] ?? "—"}
                          </div>
                        </div>
                        <DashboardSelect
                          label={"Map " + header}
                          options={csvFields}
                          value={file.fields[index] ?? "skip"}
                          onChange={(field) =>
                            setFile({
                              ...file,
                              fields: file.fields.map((f, i) =>
                                i === index ? field : f,
                              ),
                            })
                          }
                        />
                      </div>
                    ))}
                  </fieldset>
                  {issues.length ? (
                    <p role="alert" className="text-red-600">
                      {issues[0]}
                    </p>
                  ) : (
                    <p className="leading-5 text-muted-foreground">
                      We’ll check the file before saving subscribers. Blank
                      contact fields keep their existing values.
                    </p>
                  )}
                </>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => picker.current?.click()}
                    className="grid w-full justify-items-center gap-2 rounded-lg border border-dashed p-7 hover:bg-border/30"
                  >
                    <TbUpload size={18} />
                    <span className="font-medium">Choose a CSV file</span>
                    <span className="text-muted-foreground">
                      UTF-8 · Up to 250 MB
                    </span>
                  </button>
                  <p className="leading-5 text-muted-foreground">
                    Include a header row and an email or external ID for each
                    subscriber. You’ll review the columns before importing.
                  </p>
                </>
              )}
            </>
          )}
          {!file && !!previous?.length && (
            <section className="space-y-2">
              <h3 className="font-medium">Recent imports</h3>
              <div className="max-h-[30dvh] divide-y overflow-y-auto rounded-md border">
                {previous.map((item) => (
                  <div key={item.publicId} className="space-y-1 p-3">
                    <div className="flex justify-between gap-2">
                      <span className="truncate">{item.filename}</span>
                      <time className="shrink-0 text-muted-foreground">
                        {new Date(item.createdAt).toLocaleDateString()}
                      </time>
                    </div>
                    <p className="text-muted-foreground">{status(item)}</p>
                    {failures(item)}
                    {item.message && <p>{item.message}</p>}
                  </div>
                ))}
              </div>
            </section>
          )}
          {error && (
            <p role="alert" className="text-red-600 dark:text-red-400">
              {error}
            </p>
          )}
          {percent !== undefined ? (
            <div className="space-y-2">
              <div className="flex justify-between">
                <span role="status">Uploading · {percent}%</span>
                <button
                  className="underline"
                  onClick={() => transfer.current?.abort()}
                >
                  Cancel upload
                </button>
              </div>
              <progress
                className="h-1.5 w-full accent-emerald-600"
                max={100}
                value={percent}
              />
            </div>
          ) : (
            pending && <p role="status">{pending}</p>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2">
            {active && (
              <button
                disabled={busy}
                className="mr-auto underline"
                onClick={() => void change(active, "cancel")}
              >
                Cancel import
              </button>
            )}
            <button disabled={busy} className={secondary} onClick={onClose}>
              Close
            </button>
            {!unavailable && file && !active && (
              <button
                disabled={busy || !!issues.length}
                className={listCreateClass}
                onClick={() => void upload()}
              >
                Check file
              </button>
            )}
            {!unavailable &&
              active?.status === "ready" &&
              active.total > active.invalid && (
                <button
                  className={listCreateClass}
                  disabled={
                    busy ||
                    ((active.optedIn > 0 || !!active.listId) &&
                      confirmed !== active.publicId)
                  }
                  onClick={() => void change(active, "start")}
                >
                  Import {format(active.total - active.invalid)}
                </button>
              )}
          </div>
        </DialogPanel>
      </div>
    </Dialog>
  );
}
