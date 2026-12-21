import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { TbArrowUpRight, TbCheck, TbCopy } from "react-icons/tb";

import type { WorkspaceDto } from "@subscriber.dev/api-client/hooks";
import {
  getListIntegrationsQueryKey,
  getManagedSending,
  saveManagedSender,
  verifyManagedSender,
} from "@subscriber.dev/api-client/hooks";

import { errorMessage } from "./errorMessage";
import { CONTACT_EMAIL } from "./Marketing";

const button =
  "inline-flex shrink-0 items-center justify-center gap-1 rounded-md border bg-background px-3 py-1.5 text-xs hover:bg-foreground/5 disabled:opacity-50";
const field =
  "mt-1.5 w-full min-w-0 rounded-md border bg-background px-2.5 py-2";
const labels = {
  approved: "Approved",
  pending: "Pending verification",
  active: "Active",
  suspended: "Suspended",
};

function CopyValue({ label, value }: { label: string; value: string }) {
  const [status, setStatus] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setStatus("Copied");
    } catch {
      setStatus("Select text to copy");
    }
    setTimeout(() => setStatus(""), 2000);
  }
  return (
    <div className="flex min-w-0 items-start gap-2">
      <div className="min-w-0 flex-1">
        <span className="block text-[10px] text-muted-foreground">{label}</span>
        <code className="font-[inherit] wrap-anywhere select-all">{value}</code>
      </div>
      <button
        type="button"
        className="rounded p-1 hover:bg-foreground/5"
        title={"Copy " + label.toLowerCase()}
        aria-label={"Copy " + label.toLowerCase() + " " + value}
        onClick={() => void copy()}
      >
        {status === "Copied" ? <TbCheck size={14} /> : <TbCopy size={14} />}
      </button>
      {status && (
        <span role="status" className="text-[10px]">
          {status}
        </span>
      )}
    </div>
  );
}
export default function ManagedSending({
  user,
  environment,
  workspace,
  otherProvider,
}: {
  user: string;
  environment: string;
  workspace?: WorkspaceDto;
  otherProvider: boolean;
}) {
  const cache = useQueryClient();
  const options = { headers: { "x-environment-id": environment } };
  const scope = ["dashboard", user, environment];
  const queryKey = [...scope, "managed-sending"];
  const query = useQuery({
    queryKey,
    queryFn: async ({ signal }) =>
      (await getManagedSending({ ...options, signal })).data,
    retry: false,
    refetchInterval: (q) =>
      q.state.data?.status === "pending" ? 30000 : false,
  });
  const data = query.data;
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const body = [
    "I'd like to discuss managed sending.",
    "",
    "Workspace " +
      (workspace?.name ?? "") +
      " (" +
      (workspace?.publicId ?? "") +
      ")",
    "Environment " + environment,
    "Sending domain " + (data?.domain ?? ""),
    "Expected monthly emails ",
    "How recipients opted in ",
  ].join("\n");
  const contact = (
    <a
      className="inline-flex shrink-0 items-center gap-1 text-xs hover:underline"
      href={
        "mailto:" +
        CONTACT_EMAIL +
        "?subject=Managed%20sending&body=" +
        encodeURIComponent(body)
      }
    >
      Contact support
      <TbArrowUpRight size={14} />
    </a>
  );
  async function submit(form?: HTMLFormElement) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const fields = form ? new FormData(form) : null;
      const value = (key: string) => {
        const item = fields?.get(key);
        return typeof item === "string" ? item.trim() : "";
      };
      await cache.cancelQueries({ queryKey });
      const result = fields
        ? await saveManagedSender(
            {
              fromEmail: value("fromEmail"),
              fromName: value("fromName") || null,
              replyTo: value("replyTo") || null,
            },
            options,
          )
        : await verifyManagedSender(options);
      cache.setQueryData(queryKey, {
        ...result.data,
        canManage: data?.canManage,
      });
      setEditing(false);
    } catch (e) {
      setError(
        errorMessage(
          e,
          "Couldn’t verify your settings. Try again or contact support.",
        ),
      );
    } finally {
      await Promise.all(
        [
          queryKey,
          [...scope, "integrations"],
          [environment, ...getListIntegrationsQueryKey()],
          [...scope, "setup"],
        ].map((key) => cache.invalidateQueries({ queryKey: key })),
      );
      setBusy(false);
    }
  }
  if (!data)
    return query.isError ? (
      <p className="mt-4 text-xs">
        Managed sending unavailable.{" "}
        <button onClick={() => void query.refetch()} className="underline">
          Retry
        </button>
      </p>
    ) : null;
  if (data.status === "unapproved")
    return (
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed px-4 py-3.5 text-xs">
        <div>
          <h3 className="font-medium">Managed sending</h3>
          <p className="mt-1 text-muted-foreground">
            Send through subscriber.dev without managing an email provider.
          </p>
        </div>
        {contact}
      </div>
    );
  const suspended = data.status === "suspended";
  const admin = !!data.canManage;
  const hasSender = !!data.fromEmail;
  return (
    <section className="mt-4 min-w-0 space-y-4 rounded-lg border p-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-medium">Managed sending</h3>
          <span
            className={
              "rounded px-1.5 py-0.5 text-[10px] " +
              (data.status === "active"
                ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                : "bg-amber-500/10 text-amber-700 dark:text-amber-400")
            }
          >
            {labels[data.status]}
          </span>
        </div>
        {contact}
      </div>
      <div className="flex flex-wrap justify-between gap-3">
        <span className="wrap-anywhere">{data.domain}</span>
        <span className="text-muted-foreground tabular-nums">
          {data.used?.toLocaleString()} / {data.monthlyLimit?.toLocaleString()}{" "}
          workspace emails this month
        </span>
      </div>
      {!!data.reserved && (
        <p>
          {data.reserved.toLocaleString()} additional sends reserved for
          broadcasts.
        </p>
      )}
      {data.checkFailed && !suspended && (
        <p role="status">
          The latest verification could not finish. We’ll retry automatically.
        </p>
      )}
      {suspended ? (
        <p>Sending is paused. Contact support to resume.</p>
      ) : otherProvider ? (
        <p>
          Disconnect your other email providers to use managed sending. Delivery
          will pause until verification completes.
        </p>
      ) : (
        <>
          {admin && (editing || !hasSender) ? (
            <form
              className="grid min-w-0 gap-4"
              onSubmit={(e) => {
                e.preventDefault();
                void submit(e.currentTarget);
              }}
            >
              <label>
                From address
                <input
                  className={field}
                  name="fromEmail"
                  type="email"
                  required
                  defaultValue={data.fromEmail ?? ""}
                  placeholder={"hello@" + data.domain}
                />
              </label>
              <div className="grid min-w-0 gap-3 @lg:grid-cols-2">
                <label>
                  Sender name
                  <input
                    name="fromName"
                    className={field}
                    maxLength={100}
                    defaultValue={data.fromName ?? ""}
                    placeholder="Optional"
                  />
                </label>
                <label>
                  Reply-to address
                  <input
                    name="replyTo"
                    className={field}
                    type="email"
                    defaultValue={data.replyTo ?? ""}
                    placeholder="Optional"
                  />
                </label>
              </div>
              <div className="flex gap-2">
                <button disabled={busy} className={button}>
                  {busy
                    ? "Saving…"
                    : hasSender
                      ? "Save sender"
                      : "Set up domain"}
                </button>
                {hasSender && (
                  <button
                    type="button"
                    className={button}
                    disabled={busy}
                    onClick={() => {
                      setEditing(false);
                      setError("");
                    }}
                  >
                    Cancel
                  </button>
                )}
              </div>
            </form>
          ) : hasSender ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="wrap-anywhere">
                {data.fromName && data.fromName + " · "}
                {data.fromEmail}
              </span>
              {admin && (
                <button className={button} onClick={() => setEditing(true)}>
                  Edit sender
                </button>
              )}
            </div>
          ) : (
            <p>Ask the workspace admin to configure your sender.</p>
          )}
          {hasSender && (
            <details open={data.status === "pending"} className="border-t pt-3">
              <summary className="cursor-pointer font-medium">
                DNS records
              </summary>
              <p className="my-3 leading-5 text-muted-foreground">
                Add these records at your DNS provider. Use DNS only for CNAMEs.
                Leave your inbox MX records unchanged. Verification runs
                automatically.
              </p>
              <ul className="divide-y">
                {data.records?.map((r) => (
                  <li
                    key={r.type + r.name}
                    className="grid min-w-0 gap-2 py-3 text-[11px]"
                  >
                    <div className="flex items-center justify-between">
                      <span>{r.type}</span>
                      <span
                        className={
                          r.verified
                            ? "text-emerald-700 dark:text-emerald-400"
                            : "text-muted-foreground"
                        }
                      >
                        {r.verified ? "Verified" : "Pending"}
                      </span>
                    </div>
                    <CopyValue label="Name" value={r.name} />
                    <CopyValue label="Value" value={r.value} />
                  </li>
                ))}
              </ul>
              {data.dmarc === "check_parent" && (
                <p className="my-3 leading-5 text-muted-foreground">
                  No DMARC policy found directly on this domain. Check whether
                  your parent domain already covers it.
                </p>
              )}
              {data.status === "pending" &&
                !!data.records?.length &&
                data.records.every((r) => r.verified) && (
                  <p className="my-3">
                    DNS records found. Waiting for final verification.
                  </p>
                )}
              <div className="mt-3 flex flex-wrap items-center gap-3">
                {admin && (
                  <button
                    className={button}
                    disabled={busy}
                    onClick={() => void submit()}
                  >
                    {busy ? "Checking…" : "Verify records"}
                  </button>
                )}
                {data.checkedAt && (
                  <span className="text-[11px] text-muted-foreground">
                    Checked {new Date(data.checkedAt).toLocaleString()}
                  </span>
                )}
              </div>
            </details>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
    </section>
  );
}
