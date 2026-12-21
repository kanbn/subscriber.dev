import { Dialog, DialogPanel, DialogTitle } from "@headlessui/react";
import { useEffect, useState } from "react";

import type { PreviewDraftResponseDto } from "@subscriber.dev/api-client/hooks";

import { DashboardSelect } from "./DashboardSelect";
import { monoStack } from "./Marketing";

export function LastSaved({ at }: { at: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 15000);
    return () => window.clearInterval(interval);
  }, []);
  const date = new Date(at);
  const minutes = Math.max(0, Math.floor((now - date.getTime()) / 60000));
  const label =
    minutes === 0
      ? "just now"
      : minutes < 60
        ? `${minutes} min ago`
        : date.toLocaleString(undefined, {
            dateStyle: "medium",
            timeStyle: "short",
          });
  return (
    <time dateTime={at} title={date.toLocaleString()}>
      Saved {label}
    </time>
  );
}

function windowLabel(hours: number | null) {
  return hours ? `Over ${hours} hour${hours === 1 ? "" : "s"}` : "Immediately";
}

export function DeliveryWindow({
  hours,
  readOnly,
  onChange,
}: {
  hours: number | null;
  readOnly: boolean;
  onChange: (value: number | null) => void;
}) {
  const durations = [0, 1, 3, 6, 12, 24, 48];
  // Keep a saved API or legacy duration visible until the user changes it.
  if (hours && !durations.includes(hours)) {
    durations.push(hours);
    durations.sort((a, b) => a - b);
  }
  return (
    <div className="flex items-center justify-between gap-3">
      <span>Delivery</span>
      {readOnly ? (
        <span className="text-muted-foreground">{windowLabel(hours)}</span>
      ) : (
        <DashboardSelect
          compact
          label="Send over"
          value={String(hours ?? 0)}
          options={durations.map((value) => [
            String(value),
            value ? `Over ${value}h` : "Immediately",
          ])}
          onChange={(value) => onChange(Number(value) || null)}
        />
      )}
    </div>
  );
}

type Change = NonNullable<PreviewDraftResponseDto["planChange"]>;
export function PlanNotice({ change }: { change: Change }) {
  const target = change.plan && (
    <>
      <span className="capitalize">{change.plan}</span> (${change.price}/
      {change.interval})
    </>
  );
  return (
    <p className="mt-2 leading-relaxed">
      Your plan covers {change.limit.toLocaleString()} subscribers.{" "}
      {change.action === "upgrade" ? (
        target ? (
          <>Reduce the audience or upgrade to {target} before sending.</>
        ) : (
          "Reduce the audience or contact support for a larger plan."
        )
      ) : (
        <>
          If you stay over the limit for three days, your plan will
          automatically change to {target}.
        </>
      )}
    </p>
  );
}

export function ConfirmBroadcast({
  listName,
  broad,
  preview,
  subject,
  sender,
  hours,
  busy,
  onClose,
  onSend,
}: {
  listName?: string;
  broad: boolean;
  preview: PreviewDraftResponseDto;
  subject: string;
  sender: string;
  hours: number | null;
  busy: boolean;
  onClose: () => void;
  onSend: () => void;
}) {
  const [confirmedBroad, setConfirmedBroad] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const { matchedCount, planChange } = preview;
  const label = `Send to ${matchedCount.toLocaleString()} subscriber${matchedCount === 1 ? "" : "s"}`;
  return (
    <Dialog
      open
      onClose={() => {
        if (!busy) onClose();
      }}
      className="relative z-50"
    >
      <div className="fixed inset-0 bg-black/40" aria-hidden="true" />
      <div className="fixed inset-0 grid place-items-center">
        <DialogPanel
          style={{ fontFamily: monoStack }}
          className="max-h-[90dvh] w-[min(28rem,92vw)] space-y-4 overflow-auto rounded-lg border bg-background p-5 text-xs text-foreground shadow-lg"
        >
          <DialogTitle className="text-sm font-semibold">{label}?</DialogTitle>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 wrap-anywhere">
            <dt className="text-muted-foreground">From</dt>
            <dd>{sender}</dd>
            <dt className="text-muted-foreground">Subject</dt>
            <dd>{subject}</dd>
            <dt className="text-muted-foreground">Delivery</dt>
            <dd>{windowLabel(hours)}</dd>
          </dl>
          {listName && <p>List · {listName}</p>}
          {broad && (
            <label className="flex items-start gap-2 rounded-md border p-3">
              <input
                type="checkbox"
                disabled={busy}
                checked={confirmedBroad}
                onChange={(e) => setConfirmedBroad(e.target.checked)}
              />
              I understand this audience can include people who opted out of
              individual lists. Global opt-outs still apply.
            </label>
          )}
          <p>Sending starts now and locks this broadcast.</p>
          {planChange && (
            <div className="rounded-md border px-3 pb-3">
              <PlanNotice change={planChange} />
              <label className="mt-3 flex items-start gap-2">
                <input
                  type="checkbox"
                  checked={accepted}
                  disabled={busy}
                  onChange={(e) => setAccepted(e.target.checked)}
                />
                I agree to the automatic plan change and new price.
              </label>
            </div>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="rounded-md border px-3 py-2"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={
                busy ||
                (broad && !confirmedBroad) ||
                (!!planChange && !accepted)
              }
              onClick={onSend}
              className="rounded-md bg-foreground px-3 py-2 text-background disabled:opacity-50"
            >
              {busy ? "Sending…" : label}
            </button>
          </div>
        </DialogPanel>
      </div>
    </Dialog>
  );
}
