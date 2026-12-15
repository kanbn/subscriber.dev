import { Menu, Transition } from "@headlessui/react";
import { Fragment } from "react";
import { HiCheck } from "react-icons/hi2";
import { twMerge } from "tailwind-merge";

import { menuContentClass, menuItemClass } from "./menuStyles";

interface Workspace {
  publicId: string;
  name: string;
}

export function WorkspaceMenu({
  workspace,
  availableWorkspaces,
  isLoading,
  isCollapsed,
  switchWorkspace,
}: {
  workspace?: Workspace;
  availableWorkspaces: Workspace[];
  isLoading: boolean;
  isCollapsed: boolean;
  switchWorkspace: (item: Workspace) => void;
}) {
  return (
    <Menu as="div" className="relative inline-block w-full pb-3 text-left">
      <div>
        {isLoading || !workspace ? (
          <div
            className={twMerge(
              "mb-1 flex h-[34px] items-center p-1.5",
              isCollapsed && "md:mb-1.5 md:h-9 md:w-9 md:justify-center md:p-0",
            )}
          >
            <div className="h-6 w-6 animate-pulse rounded-md bg-light-300 dark:bg-dark-300" />
            <div
              className={twMerge(
                "ml-2 h-3 w-24 animate-pulse rounded bg-light-300 dark:bg-dark-300",
                isCollapsed && "md:hidden",
              )}
            />
          </div>
        ) : (
          <div
            className={twMerge(
              "flex items-center justify-start gap-1",
              isCollapsed && "md:flex-col-reverse md:items-center",
            )}
          >
            <Menu.Button
              aria-label={`Switch workspace: ${workspace.name}`}
              className={twMerge(
                "mb-1 flex h-[34px] min-w-0 flex-1 items-center justify-start rounded-md p-1.5 hover:bg-light-200 dark:hover:bg-dark-200",
                isCollapsed &&
                  "md:mb-1.5 md:h-9 md:w-9 md:flex-none md:justify-center md:p-0",
              )}
              title={isCollapsed ? workspace.name : undefined}
            >
              <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-indigo-700">
                <span className="text-xs leading-none font-bold text-white">
                  {workspace.name.charAt(0).toUpperCase()}
                </span>
              </span>
              <span
                className={twMerge(
                  "ml-2 min-w-0 flex-1 truncate text-left text-xs font-bold text-neutral-900 dark:text-dark-1000",
                  isCollapsed && "md:hidden",
                )}
              >
                {workspace.name}
              </span>
            </Menu.Button>
          </div>
        )}
      </div>

      <Transition
        as={Fragment}
        enter="transition ease-out duration-100"
        enterFrom="transform opacity-0 scale-95"
        enterTo="transform opacity-100 scale-100"
        leave="transition ease-in duration-75"
        leaveFrom="transform opacity-100 scale-100"
        leaveTo="transform opacity-0 scale-95"
      >
        <Menu.Items
          className={twMerge(
            menuContentClass,
            "absolute left-0 origin-top-left",
            isCollapsed ? "w-48" : "w-full",
          )}
        >
          {availableWorkspaces.map((availableWorkspace) => (
            <Menu.Item key={availableWorkspace.publicId}>
              <button
                onClick={() => switchWorkspace(availableWorkspace)}
                className={menuItemClass}
              >
                <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] bg-indigo-700 text-[10px] leading-none font-medium text-white">
                  {availableWorkspace.name.charAt(0).toUpperCase()}
                </span>
                <span className="truncate">{availableWorkspace.name}</span>
                {workspace?.publicId === availableWorkspace.publicId && (
                  <HiCheck
                    className="ml-auto h-3.5 w-3.5 shrink-0"
                    aria-hidden="true"
                  />
                )}
              </button>
            </Menu.Item>
          ))}
        </Menu.Items>
      </Transition>
    </Menu>
  );
}
