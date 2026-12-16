import { Dialog, DialogPanel, DialogTitle } from "@headlessui/react";
import { useState } from "react";
import { TbPlayerPause, TbPlayerPlay } from "react-icons/tb";

import type { BroadcastResponseDto } from "@subscriber.dev/api-client/hooks";
import {
  cancelBroadcast,
  pauseBroadcast,
  resumeBroadcast,
} from "@subscriber.dev/api-client/hooks";

import { useErrorToast } from "~/components/Toast";
import { errorMessage } from "./errorMessage";
import { monoStack } from "./Marketing";

const button = "rounded-md border px-3 py-2 disabled:opacity-50";
const panel =
  "w-[min(26rem,92vw)] space-y-4 rounded-lg border bg-background p-5 text-xs shadow-lg";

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
  const showError = useErrorToast();
  const paused = broadcast.status === "paused";
  async function change(
    action:
      typeof pauseBroadcast | typeof resumeBroadcast | typeof cancelBroadcast,
  ) {
    if (busy) return;
    setBusy(true);
    try {
      await action(encodeURIComponent(broadcast.publicId), {
        headers: { "x-environment-id": environment },
      });
    } catch (cause) {
      showError(errorMessage(cause, "Couldn’t update delivery. Try again."));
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
