import { Menu } from "@headlessui/react";
import { useTheme } from "next-themes";
import { HiCheck } from "react-icons/hi2";
import { twMerge } from "tailwind-merge";

import { DOCS_URL } from "./Marketing";
import { menuContentClass, menuItemClass } from "./menuStyles";

export function AccountMenu({
  email,
  collapsed,
  onSignOut,
}: {
  email: string;
  collapsed: boolean;
  onSignOut: () => void;
}) {
  const { theme, setTheme } = useTheme();
  return (
    <Menu as="div" className="relative w-full text-left">
      <Menu.Button
        aria-label="Account menu"
        title={collapsed ? email : undefined}
        className="flex w-full items-center rounded-md p-1.5 hover:bg-light-200 dark:hover:bg-dark-200"
      >
        <span className="grid size-6 shrink-0 place-items-center rounded-full bg-border font-semibold">
          {email.slice(0, 1).toUpperCase()}
        </span>
        <span className={twMerge("mx-2 truncate", collapsed && "md:hidden")}>
          {email}
        </span>
      </Menu.Button>
      <Menu.Items
        className={twMerge(
          menuContentClass,
          "absolute bottom-[40px] left-0 w-full",
          collapsed && "md:w-48",
        )}
      >
        <div className="px-2.5 py-1.5 text-xs text-muted-foreground">Theme</div>
        {["system", "dark", "light"].map((value) => (
          <Menu.Item key={value}>
            <button className={menuItemClass} onClick={() => setTheme(value)}>
              <span className="capitalize">{value}</span>
              {theme === value && (
                <HiCheck aria-hidden="true" className="ml-auto size-3.5" />
              )}
            </button>
          </Menu.Item>
        ))}
        <div className="my-1 border-t" />
        <Menu.Item>
          <a
            href={DOCS_URL}
            target="_blank"
            rel="noreferrer"
            className={menuItemClass}
          >
            Documentation
          </a>
        </Menu.Item>
        <Menu.Item>
          <button className={menuItemClass} onClick={onSignOut}>
            Sign out
          </button>
        </Menu.Item>
      </Menu.Items>
    </Menu>
  );
}
