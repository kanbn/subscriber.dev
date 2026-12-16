import type { ReactNode } from "react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { TbAlertCircle, TbX } from "react-icons/tb";

import { monoStack } from "./Marketing";

const ToastContext = createContext<((message: string) => void) | null>(null);

export function useErrorToast() {
  const show = useContext(ToastContext);
  if (!show) throw new Error("ToastProvider is missing");
  return show;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ message: string; id: number }>();
  const show = useCallback((message: string) => {
    setToast((previous) => ({ message, id: (previous?.id ?? 0) + 1 }));
  }, []);
  const dismiss = useCallback(() => setToast(undefined), []);
  return (
    <ToastContext.Provider value={show}>
      {children}
      {toast && (
        <ErrorToast key={toast.id} message={toast.message} dismiss={dismiss} />
      )}
    </ToastContext.Provider>
  );
}

function ErrorToast({
  message,
  dismiss,
}: {
  message: string;
  dismiss: () => void;
}) {
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused) return;
    const timer = window.setTimeout(dismiss, 6000);
    return () => window.clearTimeout(timer);
  }, [paused, dismiss]);

  // Keep the alert in the active dialog's focus scope and above its backdrop.
  const host =
    document.querySelector("dialog[open], [data-toast-host]") ?? document.body;
  return createPortal(
    <div
      role="alert"
      style={{ fontFamily: monoStack }}
      className={`fixed inset-x-0 ${host === document.body ? "bottom-5" : "bottom-24"} z-[300] mx-auto flex w-fit max-w-[min(26rem,calc(100vw-2rem))] items-start gap-2.5 rounded-lg border bg-background px-3.5 py-3 text-left text-xs leading-5 text-foreground shadow-lg`}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <TbAlertCircle
        aria-hidden="true"
        className="mt-0.5 shrink-0 text-red-600 dark:text-red-400"
        size={16}
      />
      <span className="min-w-0 wrap-anywhere">{message}</span>
      <button
        type="button"
        aria-label="Dismiss notification"
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          dismiss();
        }}
        className="grid size-5 shrink-0 place-items-center rounded text-muted-foreground hover:bg-border/50 hover:text-foreground"
      >
        <TbX size={13} aria-hidden="true" />
      </button>
    </div>,
    host,
  );
}
