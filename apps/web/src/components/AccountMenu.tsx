import Link from "next/link";
import { Menu } from "@headlessui/react";
import { useTheme } from "next-themes";
import { HiCheck } from "react-icons/hi2";
import { twMerge } from "tailwind-merge";

import { DOCS_URL } from "./Marketing";
import { menuContentClass, menuItemClass } from "./menuStyles";
import { ProfileImage } from "./ProfileImage";

export function AccountMenu({
  email,
  image,
  href,
  onNavigate,
  collapsed,
  onSignOut,
}: {
  email: string;
  image?: string | null;
  href: string;
  onNavigate: (event: { preventDefault: () => void }) => void;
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
        <ProfileImage image={image} email={email} size={24} />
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
        <Menu.Item>
          <Link href={href} onNavigate={onNavigate} className={menuItemClass}>
            Account settings
          </Link>
        </Menu.Item>
        <div className="my-1 border-t" />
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
