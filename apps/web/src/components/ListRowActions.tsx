import Link from "next/link";
import {
  Dialog,
  DialogPanel,
  DialogTitle,
  Menu,
  MenuButton,
  MenuItem,
  MenuItems,
} from "@headlessui/react";
import { useState } from "react";
import { TbCopy, TbDots, TbEdit, TbEye, TbTrash } from "react-icons/tb";
import { twMerge } from "tailwind-merge";

import { useErrorToast } from "~/components/Toast";
import { errorMessage } from "./errorMessage";
import { monoStack } from "./Marketing";
import { menuContentClass, menuItemClass } from "./menuStyles";

export function ListRowActions({
  name,
  url,
  editable = true,
  onDuplicate,
  copying = false,
  onDelete,
}: {
  name: string;
  url: string;
  editable?: boolean;
  onDuplicate?: () => void;
  copying?: boolean;
  onDelete?: () => void;
}) {
  return (
    <Menu>
      <MenuButton
        aria-label={`Actions for ${name}`}
        className="relative z-10 inline-grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-border/60 hover:text-foreground"
      >
        <TbDots size={16} aria-hidden="true" />
      </MenuButton>
      <MenuItems
        style={{ fontFamily: monoStack }}
        anchor="bottom end"
        className={twMerge(menuContentClass, "w-40 [--anchor-gap:4px]")}
      >
        <MenuItem>
          <Link className={menuItemClass} href={url}>
            {editable ? <TbEdit size={14} /> : <TbEye size={14} />}
            {editable ? "Edit" : "View"}
          </Link>
        </MenuItem>
        {onDuplicate && (
          <MenuItem disabled={copying}>
            <button
              type="button"
              className={menuItemClass}
              disabled={copying}
              onClick={() => onDuplicate()}
            >
              <TbCopy size={14} />
              Duplicate
            </button>
          </MenuItem>
        )}
        {onDelete && (
          <MenuItem>
            <button className={menuItemClass} onClick={() => onDelete()}>
              <TbTrash size={14} />
              Delete
            </button>
          </MenuItem>
        )}
      </MenuItems>
    </Menu>
  );
}

export function DeleteListItemDialog({
  name,
  resource,
  onClose,
  onDelete,
}: {
  name: string;
  resource: "workflow" | "broadcast";
  onClose: () => void;
  onDelete: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const showError = useErrorToast();
  async function remove() {
    if (busy) return;
    setBusy(true);
    try {
      await onDelete();
      onClose();
    } catch (cause) {
      showError(
        errorMessage(
          cause,
          resource === "broadcast"
            ? "Couldn’t delete this broadcast. Check its status and try again."
            : "Couldn’t delete this workflow. Try again.",
        ),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open={true}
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
          className="w-[min(26rem,92vw)] space-y-4 rounded-lg border bg-background p-5 text-xs shadow-lg"
        >
          <DialogTitle className="text-sm font-semibold">
            Delete {resource}
          </DialogTitle>
          <p className="break-words">
            Delete “{name}” from this environment?
            {resource === "workflow" &&
              " Runs already in progress will continue."}
          </p>
          <div className="flex justify-end gap-2">
            <button
              className="rounded-md border px-3 py-2"
              disabled={busy}
              onClick={() => onClose()}
            >
              Cancel
            </button>
            <button
              className="rounded-md bg-red-700 px-3 py-2 text-white"
              disabled={busy}
              onClick={() => void remove()}
            >
              {busy ? "Deleting…" : "Delete"}
            </button>
          </div>
        </DialogPanel>
      </div>
    </Dialog>
  );
}
