import { Dialog, DialogPanel, DialogTitle } from "@headlessui/react";
import { useState } from "react";
import { TbPlayerPause, TbPlayerPlay } from "react-icons/tb";

import type {
  BroadcastResponseDto,
  EmailContentDto,
} from "@subscriber.dev/api-client/hooks";
import {
  cancelBroadcast,
  pauseBroadcast,
  resumeBroadcast,
  sendTestEmail,
} from "@subscriber.dev/api-client/hooks";

import { errorMessage } from "./editor/emailMedia";
import { monoStack } from "./Marketing";

const button = "rounded-md border px-3 py-2 disabled:opacity-50";
const panel =
  "w-[min(26rem,92vw)] space-y-4 rounded-lg border bg-background p-5 text-xs shadow-lg";

export function TestEmailDialog({
  email,
  environment,
  content,
  onClose,
  onSent,
}: {
  email: string;
  environment: string;
  content: EmailContentDto;
  onClose: () => void;
  onSent: (address: string) => void;
}) {
  const [to, setTo] = useState(email);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await sendTestEmail(
        { ...content, to: to.trim() },
        { headers: { "x-environment-id": environment } },
      );
      if (result.status !== 200)
        throw new Error("Couldn’t send the test email.");
      onSent(result.data.to);
    } catch (cause) {
      setError(errorMessage(cause, "Couldn’t send the test email."));
      setBusy(false);
    }
  }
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
        <DialogPanel style={{ fontFamily: monoStack }} className={panel}>
          <DialogTitle className="text-sm font-semibold">
            Send a test email
          </DialogTitle>
          <form onSubmit={submit} className="space-y-4">
            <label className="grid gap-2">
              Recipient
              <input
                type="email"
                required
                data-autofocus
                value={to}
                disabled={busy}
                onChange={(e) => setTo(e.target.value)}
                className="w-full rounded-md border bg-background px-3 py-2"
              />
            </label>
            <p className="text-muted-foreground">
              Only this address will receive a copy. The preview uses your
              account details.
            </p>
            {error && (
              <p role="alert" className="text-red-600 dark:text-red-400">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className={button}
                disabled={busy}
                onClick={onClose}
              >
                Cancel
              </button>
              <button
                className="rounded-md bg-foreground px-3 py-2 text-background disabled:opacity-50"
                disabled={busy || !to.trim()}
              >
                {busy ? "Sending…" : "Send test email"}
              </button>
            </div>
          </form>
        </DialogPanel>
      </div>
    </Dialog>
  );
}

export function isDelivering(status: BroadcastResponseDto["status"]) {
  return status === "pending" || status === "queued" || status === "paused";
}

export function BroadcastDelivery({
  broadcast,
  environment,
  refresh,
}: {
  broadcast: BroadcastResponseDto;
  environment: string;
  refresh: () => Promise<void>;
}) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const paused = broadcast.status === "paused";
  async function change(
    action:
      typeof pauseBroadcast | typeof resumeBroadcast | typeof cancelBroadcast,
  ) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action(encodeURIComponent(broadcast.publicId), {
        headers: { "x-environment-id": environment },
      });
    } catch (cause) {
      setError(errorMessage(cause, "Couldn’t update delivery. Try again."));
    } finally {
      setConfirm(false);
      await refresh();
      setBusy(false);
    }
  }
  return (
    <section aria-label="Delivery" className="space-y-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted-foreground" role="status">
          {broadcast.sentCount.toLocaleString()} sent ·{" "}
          {broadcast.failedCount.toLocaleString()} failed ·{" "}
          {broadcast.skippedCount.toLocaleString()} skipped ·{" "}
          {broadcast.pendingCount.toLocaleString()} pending ·{" "}
          {broadcast.bouncedCount.toLocaleString()} bounced
        </p>
        {isDelivering(broadcast.status) && (
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              className={button + " inline-flex items-center gap-1.5"}
              onClick={() =>
                void change(paused ? resumeBroadcast : pauseBroadcast)
              }
            >
              {paused ? (
                <TbPlayerPlay size={13} />
              ) : (
                <TbPlayerPause size={13} />
              )}
              {paused ? "Resume" : "Pause"}
            </button>
            <button
              type="button"
              disabled={busy}
              className={button + " text-red-600 dark:text-red-400"}
              onClick={() => setConfirm(true)}
            >
              Cancel delivery
            </button>
          </div>
        )}
      </div>
      {error && (
        <p role="alert" className="text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
      <Dialog
        open={confirm && isDelivering(broadcast.status)}
        onClose={() => {
          if (!busy) setConfirm(false);
        }}
        className="relative z-50"
      >
        <div className="fixed inset-0 bg-black/40" aria-hidden="true" />
        <div className="fixed inset-0 grid place-items-center">
          <DialogPanel style={{ fontFamily: monoStack }} className={panel}>
            <DialogTitle className="text-sm font-semibold">
              Cancel delivery?
            </DialogTitle>
            <p className="break-words">
              Stop sending “{broadcast.name}” to remaining subscribers? Emails
              already in progress may still arrive. This can’t be undone.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className={button}
                disabled={busy}
                onClick={() => setConfirm(false)}
              >
                Go back
              </button>
              <button
                type="button"
                className="rounded-md bg-red-700 px-3 py-2 text-white disabled:opacity-50"
                disabled={busy}
                onClick={() => void change(cancelBroadcast)}
              >
                {busy ? "Cancelling…" : "Cancel delivery"}
              </button>
            </div>
          </DialogPanel>
        </div>
      </Dialog>
    </section>
  );
}
