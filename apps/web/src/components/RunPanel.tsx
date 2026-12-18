import type { ReactNode } from "react";
import Link from "next/link";
import {
  Dialog,
  DialogBackdrop,
  DialogPanel,
  DialogTitle,
} from "@headlessui/react";
import { TbMail, TbWebhook, TbX } from "react-icons/tb";

import type { ListRunsResponseDtoRunsItemStepsItem } from "@subscriber.dev/api-client/hooks";

import { monoStack } from "./Marketing";

export function RunPanel({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}) {
  return (
    <Dialog open={open} onClose={onClose} className="relative z-50">
      <DialogBackdrop
        transition
        className="fixed inset-0 bg-black/40 transition-opacity duration-200 data-closed:opacity-0 motion-reduce:transition-none"
      />
      <DialogPanel
        transition
        style={{ fontFamily: monoStack }}
        className="fixed inset-y-0 right-0 w-full max-w-[32rem] overflow-y-auto border-l bg-background p-5 text-xs text-foreground shadow-lg transition-transform duration-[220ms] ease-out data-closed:translate-x-full data-leave:duration-[180ms] data-leave:ease-in motion-reduce:transition-none"
      >
        <div className="mb-5 flex items-center justify-between">
          <DialogTitle className="text-sm font-semibold">{title}</DialogTitle>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="grid size-6 place-items-center rounded text-muted-foreground hover:bg-border/50 hover:text-foreground"
          >
            <TbX size={14} />
          </button>
        </div>
        {children}
      </DialogPanel>
    </Dialog>
  );
}

export function RunTime({ at }: { at: string }) {
  return (
    <time className="text-muted-foreground tabular-nums" dateTime={at}>
      {new Date(at).toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      })}
    </time>
  );
}

export function StepTimeline({
  steps,
  onOpen,
  runHref,
}: (
  | { runHref: string; onOpen?: never }
  | { onOpen: (id: string) => void; runHref?: never }
) & {
  steps: ListRunsResponseDtoRunsItemStepsItem[];
}) {
  if (!steps.length)
    return <p className="text-muted-foreground">No steps recorded.</p>;
  return (
    <ol aria-label="Step outcomes">
      {steps.map((step) => {
        const emailId = step.emailPublicId;
        const Icon = step.type === "webhook" ? TbWebhook : TbMail;
        const timestamp =
          step.status === "failed" ||
          step.status === "skipped" ||
          step.status === "cancelled"
            ? step.updatedAt
            : step.sentAt;
        const issue = step.status === "failed" || step.status === "bounced";
        return (
          <li
            key={step.stepOrder}
            className="group relative mb-4 flex min-w-0 gap-3 last:mb-0"
          >
            <span
              aria-hidden="true"
              className="absolute top-6 -bottom-4 left-3 w-px -translate-x-1/2 bg-border group-last:hidden"
            />
            <span className="grid size-6 shrink-0 place-items-center rounded-full border text-muted-foreground">
              <Icon size={13} aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex min-h-6 flex-wrap items-center justify-between gap-x-4 gap-y-1">
                <span className="flex max-w-full min-w-0 flex-wrap items-center gap-2">
                  {runHref !== undefined ? (
                    <Link
                      href={
                        emailId
                          ? runHref + "/emails/" + encodeURIComponent(emailId)
                          : runHref
                      }
                      prefetch={false}
                      className="capitalize underline decoration-border underline-offset-2 after:absolute after:inset-0 after:rounded hover:decoration-current hover:after:bg-foreground/5 focus-visible:after:outline-2"
                    >
                      {step.type}
                    </Link>
                  ) : emailId ? (
                    <button
                      type="button"
                      onClick={() => onOpen(emailId)}
                      aria-label={
                        "View sent email" +
                        (step.subject ? " · " + step.subject : "")
                      }
                      className="cursor-pointer underline decoration-border underline-offset-2 after:absolute after:inset-0 after:rounded hover:decoration-current hover:after:bg-foreground/5 focus-visible:after:outline-2"
                    >
                      Email
                    </button>
                  ) : (
                    <span className="capitalize">{step.type}</span>
                  )}
                  {step.subject && (
                    <span
                      className="max-w-full truncate rounded-md border px-1.5 py-0.5 text-[11px]"
                      title={step.subject}
                    >
                      {step.subject}
                    </span>
                  )}
                  <span aria-hidden="true" className="text-muted-foreground">
                    ·
                  </span>
                  <span
                    className={
                      issue
                        ? "text-red-600 dark:text-red-400"
                        : "text-muted-foreground"
                    }
                  >
                    {step.bounceType
                      ? step.bounceType === "hard"
                        ? "Hard bounce"
                        : "Soft bounce"
                      : step.status.charAt(0).toUpperCase() +
                        step.status.slice(1)}
                  </span>
                </span>
                {timestamp ? (
                  <RunTime at={timestamp} />
                ) : step.status === "pending" ? (
                  <span className="text-muted-foreground">
                    Scheduled <RunTime at={step.scheduledAt} />
                  </span>
                ) : null}
              </div>
              {step.errorMessage && (
                <p className="mt-1 wrap-anywhere text-muted-foreground">
                  {step.errorMessage}
                </p>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
