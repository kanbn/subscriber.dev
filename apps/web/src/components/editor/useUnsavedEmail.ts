import { useUnsavedChanges } from "~/hooks/useUnsavedChanges";

export function useUnsavedEmail(
  dirty: boolean,
  onDirtyChange?: (dirty: boolean) => void,
) {
  useUnsavedChanges(dirty, "Discard unsaved email changes?", onDirtyChange);
}
