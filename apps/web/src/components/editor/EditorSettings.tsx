import {
  Dialog,
  DialogBackdrop,
  DialogPanel,
  DialogTitle,
} from "@headlessui/react";
import { useEffect, useState } from "react";
import { TbLayoutSidebarRight, TbX } from "react-icons/tb";

import { monoStack } from "../Marketing";

export function useEditorSettings() {
  const [wide, setWide] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  useEffect(() => {
    const media = window.matchMedia("(min-width: 1100px)");
    function resize() {
      setWide(media.matches);
      setDrawer(false);
    }
    resize();
    media.addEventListener("change", resize);
    return () => media.removeEventListener("change", resize);
  }, []);
  const settingsOpen = wide ? !collapsed : drawer;
  function showSettings(value: boolean) {
    if (wide) setCollapsed(!value);
    else setDrawer(value);
  }
  return { wide, collapsed, drawer, setDrawer, settingsOpen, showSettings };
}

interface PanelProps {
  label: string;
  panel: ReturnType<typeof useEditorSettings>;
}

export function SettingsToggle({
  label,
  panel: { wide, settingsOpen, showSettings },
}: PanelProps) {
  return (
    <button
      type="button"
      className="flex items-center gap-2 rounded-md border p-2 text-muted-foreground hover:text-foreground aria-expanded:bg-border/40"
      aria-label={label}
      title={settingsOpen ? "Hide settings" : "Show settings"}
      aria-expanded={settingsOpen}
      onClick={() => showSettings(!settingsOpen)}
    >
      <TbLayoutSidebarRight size={16} aria-hidden="true" />
      {!wide && <span className="max-[420px]:sr-only">Settings</span>}
    </button>
  );
}

export function EditorSettings({
  label,
  panel: { wide, collapsed, drawer, setDrawer },
  children,
}: PanelProps & { children: React.ReactNode }) {
  return (
    <>
      {wide && !collapsed && (
        <aside aria-label={label} className="w-80 shrink-0 border-l px-5">
          <div className="sticky top-0 max-h-[calc(100dvh-2rem)] space-y-5 overflow-y-auto py-6">
            <h2 className="text-sm font-semibold">Settings</h2>
            {children}
          </div>
        </aside>
      )}
      {!wide && (
        <Dialog open={drawer} onClose={setDrawer} className="relative z-40">
          <DialogBackdrop
            transition
            className="fixed inset-0 bg-black/40 transition-opacity duration-200 data-closed:opacity-0 motion-reduce:transition-none"
          />
          <DialogPanel
            data-toast-host=""
            transition
            style={{ fontFamily: monoStack }}
            className="fixed inset-y-0 right-0 h-dvh w-full max-w-sm space-y-5 overflow-y-auto border-l bg-background p-5 text-foreground shadow-lg transition-transform duration-[220ms] ease-out data-closed:translate-x-full data-leave:duration-[180ms] data-leave:ease-in motion-reduce:transition-none"
          >
            <div className="flex items-center justify-between">
              <DialogTitle className="text-sm font-semibold">
                {label}
              </DialogTitle>
              <button
                type="button"
                aria-label="Close settings"
                onClick={() => setDrawer(false)}
                className="grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-border/60 hover:text-foreground"
              >
                <TbX size={12} />
              </button>
            </div>
            {children}
          </DialogPanel>
        </Dialog>
      )}
    </>
  );
}
