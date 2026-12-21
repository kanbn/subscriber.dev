import Link from "next/link";
import { Menu, MenuButton, MenuItem, MenuItems } from "@headlessui/react";
import { TbChevronDown } from "react-icons/tb";

import type {
  EnvironmentDto,
  WorkspaceDto,
} from "@subscriber.dev/api-client/hooks";

import type { SettingsTab } from "./settingsTabs";
import ApiKeys from "./ApiKeys";
import { DashboardHeader } from "./DashboardHeader";
import Environments from "./Environments";
import GeneralSettings from "./GeneralSettings";
import Integrations from "./Integrations";
import { menuContentClass, menuItemClass } from "./menuStyles";
import { settingsLabels, settingsTabs } from "./settingsTabs";
import TeamMembers from "./TeamMembers";

export default function Settings({
  tab,
  workspace,
  workspaceLabel,
  onLeaveWarning,
  guardLink,
  href,
  user,
  environment,
  environments,
  loading,
  retry,
  environmentHref,
  environmentName,
}: {
  tab: SettingsTab;
  workspace?: WorkspaceDto;
  workspaceLabel?: string;
  onLeaveWarning: (warning: string) => void;
  guardLink: (event: { preventDefault: () => void }) => void;
  href: (tab: SettingsTab) => string;
  user: string;
  environment: string;
  environments: EnvironmentDto[];
  loading: boolean;
  retry?: () => void;
  environmentHref: (id: string) => string;
  environmentName?: string;
}) {
  const tabs = settingsTabs.filter(
    (id) => id !== "api-keys" || workspace?.canDelete,
  );
  const Page = tab === "api-keys" ? ApiKeys : Integrations;
  return (
    <div className="@container">
      <DashboardHeader title="Settings" compact />
      <nav aria-label="Settings" className="mb-7">
        <div className="@md:hidden">
          <Menu>
            <MenuButton className="flex w-full items-center justify-between rounded-md border px-3 py-2 text-xs">
              {settingsLabels[tab]}
              <TbChevronDown aria-hidden size={14} />
            </MenuButton>
            <MenuItems
              anchor="bottom start"
              className={
                menuContentClass + " w-[var(--button-width)] [--anchor-gap:4px]"
              }
            >
              {tabs.map((id) => (
                <MenuItem key={id}>
                  <Link
                    className={menuItemClass}
                    href={href(id)}
                    aria-current={tab === id ? "page" : undefined}
                    onNavigate={tab === id ? undefined : guardLink}
                  >
                    {settingsLabels[id]}
                  </Link>
                </MenuItem>
              ))}
            </MenuItems>
          </Menu>
        </div>
        <div className="hidden gap-5 border-b text-xs @md:flex">
          {tabs.map((id) => (
            <Link
              key={id}
              href={href(id)}
              onNavigate={tab === id ? undefined : guardLink}
              aria-current={tab === id ? "page" : undefined}
              className={`shrink-0 border-b pb-2 font-medium @sm:px-1 @sm:pb-3 ${tab === id ? "border-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}
            >
              {settingsLabels[id]}
            </Link>
          ))}
        </div>
      </nav>
      {tab === "members" ? (
        workspace ? (
          <TeamMembers
            user={user}
            workspace={workspace}
            key={workspace.publicId}
          />
        ) : (
          <p className="text-xs">Loading members…</p>
        )
      ) : tab === "api-keys" && !workspace?.canDelete ? (
        <p className="text-xs">Only workspace admins can manage API keys.</p>
      ) : tab === "environments" ? (
        <Environments
          user={user}
          workspace={workspace}
          items={environments}
          currentId={environment}
          loading={loading}
          retry={retry}
          href={environmentHref}
        />
      ) : tab === "general" ? (
        workspace ? (
          <GeneralSettings
            workspaceLabel={workspaceLabel}
            workspace={workspace}
            user={user}
            onLeaveWarning={onLeaveWarning}
          />
        ) : (
          <div
            aria-label="Loading workspace"
            className="h-44 rounded-md bg-foreground/5 motion-safe:animate-pulse"
          />
        )
      ) : (
        <Page
          workspace={workspace}
          environment={environment}
          user={user}
          environmentName={environmentName}
        />
      )}
    </div>
  );
}
