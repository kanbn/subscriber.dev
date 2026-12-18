import { useRouter } from "next/router";
import { useEffect } from "react";

export function useUnsavedChanges(
  dirty: boolean,
  message: string,
  onDirtyChange?: (dirty: boolean) => void,
) {
  const router = useRouter();
  useEffect(() => {
    onDirtyChange?.(dirty);
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    if (!dirty) return;
    window.addEventListener("beforeunload", warn);
    const url = window.location.href;
    const state: unknown = window.history.state;
    const navigation = "navigation" in window ? window.navigation : undefined;
    const index = navigation?.currentEntry?.index;
    router.beforePopState(() => {
      if (window.location.href === url) return false;
      if (window.confirm(message)) return true;
      // popstate fires after the browser has moved to the destination entry.
      const current = navigation?.currentEntry?.index;
      if (index != null && current != null && current !== index)
        window.history.go(index - current);
      else window.history.pushState(state, "", url);
      return false;
    });
    return () => {
      onDirtyChange?.(false);
      router.beforePopState(() => true);
      window.removeEventListener("beforeunload", warn);
    };
  }, [dirty, message, onDirtyChange, router, router.asPath]);
}
