import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { TbChevronRight, TbKey, TbPlus } from "react-icons/tb";

import type { ListEnvironmentKeysResponseDtoKeysItem } from "@subscriber.dev/api-client/hooks";
import { useListEnvironmentKeys } from "@subscriber.dev/api-client/hooks";
import { ENVIRONMENT_KEY_PRESETS } from "@subscriber.dev/shared/environmentKeys";

import { ApiKeyPanel } from "./ApiKeyPanel";
import { listCreateClass } from "./ListSearchHeader";

type KeyInfo = ListEnvironmentKeysResponseDtoKeysItem;

function accessLabel({ scopes }: KeyInfo) {
  for (const preset of ["limited", "full"] as const) {
    const permissions = ENVIRONMENT_KEY_PRESETS[preset];
    if (
      scopes.length === permissions.length &&
      permissions.every((scope) => scopes.includes(scope))
    )
      return preset === "limited" ? "Limited" : "Full";
  }
  return "Custom";
}

const date = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});
const columns =
  "grid grid-cols-[minmax(0,1fr)_68px_16px] items-center gap-3 px-4 @md:grid-cols-[minmax(0,1fr)_90px_106px_16px] @xl:grid-cols-[minmax(0,1fr)_100px_116px_116px_16px]";

export default function ApiKeys({
  user,
  environment,
  environmentName,
}: {
  user: string;
  environment: string;
  environmentName?: string;
}) {
  const [panel, setPanel] = useState<"new" | { publicId: string }>();
  const [notice, setNotice] = useState("");
  const client = useQueryClient();
  const queryKey = ["dashboard", user, environment, "api-keys"];
  const query = useListEnvironmentKeys({
    request: { headers: { "x-environment-id": environment } },
    query: { enabled: !!environment, queryKey, retry: false },
  });
  const keys = query.data?.status === 200 ? query.data.data.keys : [];
  const selected =
    panel && panel !== "new"
      ? keys.find((key) => key.publicId === panel.publicId)
      : undefined;
  const unavailable = panel && panel !== "new" && !selected;
  const create = (
    <button
      disabled={
        !environment ||
        (!!notice && (query.fetchStatus !== "idle" || query.isError))
      }
      className={listCreateClass + " flex items-center gap-1.5"}
      onClick={() => {
        setNotice("");
        setPanel("new");
      }}
    >
      <TbPlus size={14} aria-hidden />
      Create API key
    </button>
  );

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-medium tracking-tight">Active keys</h2>
        {keys.length > 0 && create}
      </div>
      {(notice || unavailable) && (
        <p
          role="status"
          className="mb-4 text-xs wrap-anywhere text-muted-foreground"
        >
          {unavailable ? "This key is no longer available." : notice}
        </p>
      )}
      {query.isError ? (
        <p role="alert" className="text-xs">
          Couldn’t load API keys.{" "}
          <button className="underline" onClick={() => void query.refetch()}>
            Retry
          </button>
        </p>
      ) : query.isPending ? (
        <div
          aria-label="Loading API keys"
          className="h-40 rounded-lg bg-foreground/5 motion-safe:animate-pulse"
        />
      ) : keys.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-lg border px-5 py-12 text-center text-xs">
          <TbKey aria-hidden size={24} className="text-muted-foreground" />
          <h3 className="font-medium">No API keys yet</h3>
          <p className="mb-2 max-w-sm leading-5 text-muted-foreground">
            Create a key to let your server call the subscriber.dev API in this
            environment.
          </p>
          {create}
        </div>
      ) : (
        <div className="@container overflow-hidden rounded-lg border text-xs">
          <div
            className={
              columns + " bg-foreground/[0.025] py-3 text-muted-foreground"
            }
            aria-hidden
          >
            <span>Name</span>
            <span>Access</span>
            <span className="hidden @md:block">Last used</span>
            <span className="hidden @xl:block">Created</span>
          </div>
          <ul>
            {keys.map((key) => (
              <li key={key.publicId} className="border-t">
                <button
                  className={
                    columns +
                    " w-full py-3.5 text-left hover:bg-foreground/5 focus-visible:outline-offset-[-2px]"
                  }
                  onClick={() => {
                    setNotice("");
                    setPanel({ publicId: key.publicId });
                  }}
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium">
                      {key.name}
                    </span>
                    <span className="mt-1 block text-muted-foreground">
                      {key.start}…
                    </span>
                  </span>
                  <span className="w-fit rounded bg-foreground/5 px-1.5 py-0.5 text-[11px]">
                    {accessLabel(key)}
                  </span>
                  <span className="hidden text-muted-foreground @md:block">
                    <span className="sr-only">Last used </span>
                    {key.lastUsedAt
                      ? date.format(Date.parse(key.lastUsedAt))
                      : "Never"}
                  </span>
                  <span className="hidden text-muted-foreground @xl:block">
                    <span className="sr-only">Created </span>
                    {date.format(Date.parse(key.createdAt))}
                  </span>
                  <TbChevronRight
                    size={15}
                    aria-hidden
                    className="text-muted-foreground"
                  />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {(panel === "new" || selected) && (
        <ApiKeyPanel
          item={selected}
          environment={environment}
          environmentName={environmentName}
          close={() => setPanel(undefined)}
          refresh={(message) => {
            setNotice(message);
            void client.invalidateQueries({ queryKey });
          }}
        />
      )}
    </>
  );
}
