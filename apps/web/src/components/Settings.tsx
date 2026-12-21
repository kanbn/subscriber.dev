import Link from "next/link";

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
import { settingsLabels, settingsTabs } from "./settingsTabs";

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
  const Page = tab === "api-keys" ? ApiKeys : Integrations;
  return (
    <div className="@container">
      <DashboardHeader title="Settings" compact />
      <nav
        aria-label="Settings"
        className="mb-7 flex justify-between gap-1 overflow-x-auto border-b text-[11px] @xs:text-xs @sm:justify-start @sm:gap-5"
      >
        {settingsTabs.map((id) => (
          <Link
            key={id}
            href={href(id)}
            onNavigate={tab === id ? undefined : guardLink}
            aria-current={tab === id ? "page" : undefined}
            className={`shrink-0 border-b pb-3 font-medium @sm:px-1 ${tab === id ? "border-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}
          >
            {settingsLabels[id]}
          </Link>
        ))}
      </nav>
      {tab === "environments" ? (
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
          environment={environment}
          user={user}
          environmentName={environmentName}
        />
      )}
    </div>
  );
}
