export const settingsLabels = {
  general: "General",
  members: "Members",
  integrations: "Integrations",
  "api-keys": "API keys",
  environments: "Environments",
} as const;
export type SettingsTab = keyof typeof settingsLabels;
export const settingsTabs = Object.keys(settingsLabels) as SettingsTab[];

export function settingsTabFor(
  pathname: string,
  tab?: string | string[],
): SettingsTab {
  return (
    settingsTabs.find(
      (id) => pathname.endsWith("/settings/" + id) || tab === id,
    ) ?? "general"
  );
}
