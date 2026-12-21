import type { EnvironmentDto } from "@subscriber.dev/api-client/hooks";

export function selectEnvironment(
  choices: EnvironmentDto[],
  requested: string | string[] | undefined,
  remembered: string | null,
  refreshed: boolean,
) {
  if (requested !== undefined)
    return choices.find((item) => item.publicId === requested);
  if (!remembered) return choices[0];
  const match = choices.find((item) => item.publicId === remembered);
  // Another tab may have created the remembered environment since we cached this list.
  return match ?? (refreshed ? choices[0] : undefined);
}

export function switcherLabels(
  items: Pick<EnvironmentDto, "publicId" | "name" | "slug">[],
) {
  const names = items.map((item) => item.name.trim().toLowerCase());
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const name of names) {
    if (seen.has(name)) duplicates.add(name);
    seen.add(name);
  }
  return items.map((item) => ({
    ...item,
    name: duplicates.has(item.name.trim().toLowerCase())
      ? `${item.name} · ${item.slug || item.publicId}`
      : item.name,
  }));
}

export function accountSearchParams(
  query: {
    workspacePublicId?: string | string[];
    environmentPublicId?: string | string[];
  },
  resolvedWorkspace: string,
) {
  // Account tabs can render before the workspace list resolves.
  const workspace =
    typeof query.workspacePublicId === "string"
      ? query.workspacePublicId
      : resolvedWorkspace;
  if (!workspace) return "";
  const params = new URLSearchParams({ workspacePublicId: workspace });
  if (typeof query.environmentPublicId === "string")
    params.set("environmentPublicId", query.environmentPublicId);
  return "?" + params.toString();
}
