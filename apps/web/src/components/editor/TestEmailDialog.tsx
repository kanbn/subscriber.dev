import { Dialog, DialogPanel, DialogTitle } from "@headlessui/react";
import { useState } from "react";

import type { EmailContentDto } from "@subscriber.dev/api-client/hooks";
import { sendTestEmail } from "@subscriber.dev/api-client/hooks";

import { useErrorToast } from "~/components/Toast";
import { errorMessage } from "../errorMessage";
import { monoStack } from "../Marketing";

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
  const showError = useErrorToast();
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const result = await sendTestEmail(
        { ...content, to: to.trim() },
        { headers: { "x-environment-id": environment } },
      );
      if (result.status !== 200)
        throw new Error("Couldn’t send the test email.");
      onSent(result.data.to);
    } catch (cause) {
      showError(errorMessage(cause, "Couldn’t send the test email."));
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
        <DialogPanel
          data-toast-host=""
          style={{ fontFamily: monoStack }}
          className={panel}
        >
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
