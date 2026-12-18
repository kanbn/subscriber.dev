import Link from "next/link";

import ApiKeys from "./ApiKeys";
import { DashboardHeader } from "./DashboardHeader";
import { DashboardSelect } from "./DashboardSelect";
import Integrations from "./Integrations";

const tabs = [
  ["integrations", "Integrations"],
  ["api-keys", "API keys"],
] as const;
export type SettingsTab = (typeof tabs)[number][0];

export default function Settings({
  tab,
  href,
  user,
  environment,
  environments,
  onEnvironmentChange,
}: {
  tab: SettingsTab;
  href: (tab: SettingsTab) => string;
  user: string;
  environment: string;
  environments: { publicId: string; name: string }[];
  onEnvironmentChange: (id: string) => void;
}) {
  const current = environments.find((e) => e.publicId === environment);
  const Page = tab === "api-keys" ? ApiKeys : Integrations;
  return (
    <>
      <DashboardHeader title="Settings" compact>
        {environments.length > 1 ? (
          <DashboardSelect
            label="Environment"
            compact
            value={environment}
            options={environments.map((e) => [e.publicId, e.name] as const)}
            onChange={onEnvironmentChange}
          />
        ) : (
          <span className="truncate text-xs text-muted-foreground">
            {current?.name}
          </span>
        )}
      </DashboardHeader>
      <nav aria-label="Settings" className="mb-7 flex gap-5 border-b text-xs">
        {tabs.map(([id, label]) => (
          <Link
            key={id}
            href={href(id)}
            aria-current={tab === id ? "page" : undefined}
            className={`-mb-px border-b px-1 pb-3 font-medium ${tab === id ? "border-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}
          >
            {label}
          </Link>
        ))}
      </nav>
      <Page
        environment={environment}
        user={user}
        environmentName={current?.name}
      />
    </>
  );
}
