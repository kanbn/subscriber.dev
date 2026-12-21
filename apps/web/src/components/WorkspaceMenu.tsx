import {
  Menu,
  MenuButton,
  MenuHeading,
  MenuItem,
  MenuItems,
  MenuSection,
  MenuSeparator,
} from "@headlessui/react";
import { TbCheck, TbSelector } from "react-icons/tb";
import { twMerge } from "tailwind-merge";

import { menuContentClass, menuItemClass } from "./menuStyles";

interface Choice {
  publicId: string;
  name: string;
}

function Avatar({ name, small = false }: { name: string; small?: boolean }) {
  return (
    <span
      aria-hidden
      className={`inline-grid shrink-0 place-items-center bg-indigo-700 font-bold text-white ${small ? "size-4 rounded text-[10px]" : "size-6 rounded-md text-xs"}`}
    >
      {name.charAt(0).toUpperCase()}
    </span>
  );
}

const heading = "px-2.5 pt-2 pb-1 text-[11px] text-muted-foreground";

export function WorkspaceMenu({
  workspace,
  availableWorkspaces,
  environment,
  environments,
  isLoading,
  isCollapsed,
  switchWorkspace,
  switchEnvironment,
}: {
  workspace?: Choice;
  availableWorkspaces: Choice[];
  environment?: Choice;
  environments: Choice[];
  isLoading: boolean;
  isCollapsed: boolean;
  switchWorkspace: (item: Choice) => void;
  switchEnvironment: (id: string) => void;
}) {
  const showEnvironment =
    environments.length > 1 || (!environment && environments.length === 1);
  const showWorkspaces = availableWorkspaces.length > 1;
  const canSwitch = showEnvironment || showWorkspaces;
  const label = [workspace?.name, environment?.name]
    .filter(Boolean)
    .join(" · ");
  if (isLoading || !workspace)
    return (
      <div className="mb-4 flex h-10 items-center gap-2 px-1.5 motion-safe:animate-pulse">
        <div className="size-6 shrink-0 rounded-md bg-border" />
        <div
          className={twMerge(
            "h-3 w-24 rounded bg-border",
            isCollapsed && "md:hidden",
          )}
        />
      </div>
    );
  return (
    <Menu as="div" className="relative mb-4 text-left">
      <MenuButton
        disabled={!canSwitch}
        aria-label={
          canSwitch ? `Switch workspace or environment: ${label}` : label
        }
        title={isCollapsed ? label : undefined}
        className={twMerge(
          "flex min-h-9 w-full items-center gap-2 rounded-md p-1.5 text-left enabled:hover:bg-light-200 disabled:cursor-default data-open:bg-light-200 dark:enabled:hover:bg-dark-400 dark:data-open:bg-dark-400",
          isCollapsed && "md:justify-center",
        )}
      >
        <Avatar name={workspace.name} />
        <span className={twMerge("min-w-0 flex-1", isCollapsed && "md:hidden")}>
          <span className="block truncate text-xs font-semibold">
            {workspace.name}
          </span>
          {showEnvironment && (
            <span className="block truncate text-[11px] leading-4 text-muted-foreground">
              {environment?.name ?? "Select environment"}
            </span>
          )}
        </span>
        {canSwitch && (
          <TbSelector
            aria-hidden
            size={15}
            className={twMerge(
              "shrink-0 text-muted-foreground",
              isCollapsed && "md:hidden",
            )}
          />
        )}
      </MenuButton>
      <MenuItems
        transition
        className={twMerge(
          menuContentClass,
          "absolute top-full left-0 mt-1 max-h-[calc(100dvh-12rem)] w-full origin-top-left transition duration-100 data-closed:scale-95 data-closed:opacity-0",
          isCollapsed && "md:w-60",
        )}
      >
        {showEnvironment && (
          <MenuSection>
            <MenuHeading className={heading}>Environments</MenuHeading>
            {environments.map((item) => (
              <MenuItem key={item.publicId}>
                <button
                  className={menuItemClass}
                  aria-current={
                    item.publicId === environment?.publicId || undefined
                  }
                  onClick={() => switchEnvironment(item.publicId)}
                >
                  <span className="truncate">{item.name}</span>
                  {item.publicId === environment?.publicId && (
                    <TbCheck
                      aria-hidden
                      size={14}
                      className="ml-auto shrink-0"
                    />
                  )}
                </button>
              </MenuItem>
            ))}
          </MenuSection>
        )}
        {showEnvironment && showWorkspaces && (
          <MenuSeparator className="my-1 border-t" />
        )}
        {showWorkspaces && (
          <MenuSection>
            <MenuHeading className={heading}>Workspaces</MenuHeading>
            {availableWorkspaces.map((item) => (
              <MenuItem key={item.publicId}>
                <button
                  className={menuItemClass}
                  aria-current={
                    workspace.publicId === item.publicId || undefined
                  }
                  onClick={() => switchWorkspace(item)}
                >
                  <Avatar small name={item.name} />
                  <span className="truncate">{item.name}</span>
                  {workspace.publicId === item.publicId && (
                    <TbCheck
                      aria-hidden
                      size={14}
                      className="ml-auto shrink-0"
                    />
                  )}
                </button>
              </MenuItem>
            ))}
          </MenuSection>
        )}
      </MenuItems>
    </Menu>
  );
}
