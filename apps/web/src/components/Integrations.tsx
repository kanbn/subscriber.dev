import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { FaAws } from "react-icons/fa6";
import { SiCloudflare, SiResend, SiStripe } from "react-icons/si";
import { TbMail, TbMailFilled } from "react-icons/tb";

import {
  getListIntegrationsQueryKey,
  useListIntegrations,
} from "@subscriber.dev/api-client/hooks";

import type { Provider } from "./integrationFields";
import { DashboardHeader } from "./DashboardHeader";
import { DashboardSelect } from "./DashboardSelect";
import { names } from "./integrationFields";
import { IntegrationPanel } from "./IntegrationPanel";

const icons = {
  resend: SiResend,
  postmark: TbMailFilled,
  ses: FaAws,
  cloudflare: SiCloudflare,
  smtp: TbMail,
  stripe: SiStripe,
};
const colors = {
  resend: "",
  postmark: "text-amber-500",
  ses: "",
  cloudflare: "text-orange-500",
  smtp: "text-muted-foreground",
  stripe: "text-indigo-500",
};
const emailProviders: Provider[] = [
  "resend",
  "postmark",
  "ses",
  "cloudflare",
  "smtp",
];

export default function Integrations({
  user,
  environment,
  environments,
  onEnvironmentChange,
}: {
  user: string;
  environment: string;
  environments: { publicId: string; name: string }[];
  onEnvironmentChange: (id: string) => void;
}) {
  const [selected, setSelected] = useState<Provider>();
  const client = useQueryClient();
  const scope = ["dashboard", user, environment];
  const queryKey = [...scope, "integrations"];
  const query = useListIntegrations({
    request: { headers: { "x-environment-id": environment } },
    query: { queryKey, enabled: !!environment, retry: false },
  });
  const connected = new Map(
    query.data?.status === 200
      ? query.data.data.integrations.map((item) => [item.type, item])
      : [],
  );
  // Preserve the API's ordering, including its tie-break for equal priorities.
  const ordered = [
    ...Array.from(connected.keys()).filter((type): type is Provider =>
      emailProviders.some((provider) => provider === type),
    ),
    ...emailProviders.filter((type) => !connected.has(type)),
  ];
  const primary = ordered.find((type) => connected.has(type));
  async function refresh() {
    await Promise.all(
      [
        queryKey,
        [...scope, "trigger-sources"],
        [environment, ...getListIntegrationsQueryKey()],
      ].map((key) => client.invalidateQueries({ queryKey: key })),
    );
    const result =
      client.getQueryState<NonNullable<typeof query.data>>(queryKey);
    return result?.status === "success" && result.data?.status === 200
      ? result.data.data.integrations.find((i) => i.type === selected)
      : undefined;
  }

  function row(type: Provider) {
    const item = connected.get(type);
    const Icon = icons[type];
    const pending =
      type === "stripe" &&
      item &&
      !(
        item.ready ??
        (item.webhookStatus === "automatic" || item.webhookStatus === "manual")
      );
    return (
      <li key={type} className="flex items-center gap-3 px-3 py-3.5 sm:px-4">
        <span
          className={`grid size-9 shrink-0 place-items-center rounded-lg border bg-background ${colors[type]}`}
        >
          <Icon size={20} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className="text-xs font-medium">{names[type]}</h3>
            {item && (
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] ${pending ? "bg-amber-500/10 text-amber-700 dark:text-amber-400" : type === primary || type === "stripe" ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" : "bg-foreground/5 text-muted-foreground"}`}
              >
                {pending
                  ? "Setup needed"
                  : type === "stripe"
                    ? "Connected"
                    : type === primary
                      ? "Primary"
                      : "Fallback " + ordered.indexOf(type)}
              </span>
            )}
          </div>
          {typeof item?.fromEmail === "string" && (
            <p
              className="mt-1 truncate text-xs text-muted-foreground"
              title={item.fromEmail}
            >
              {item.fromEmail}
            </p>
          )}
          {type === "stripe" && (
            <p className="mt-1 text-xs text-muted-foreground">
              {pending
                ? "Finish setting up your webhook to receive events."
                : "Start and stop workflows with billing events."}
            </p>
          )}
        </div>
        <button
          aria-label={`${item ? "Manage" : "Connect"} ${names[type]}`}
          className="rounded-md border px-3 py-1.5 text-xs hover:bg-foreground/5"
          onClick={() => setSelected(type)}
        >
          {item ? "Manage" : "Connect"}
        </button>
      </li>
    );
  }

  const current = environments.find((e) => e.publicId === environment);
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
      <div className="mb-7 border-b text-xs">
        <h2 className="-mb-px w-fit border-b border-foreground px-1 pb-3 font-medium">
          Integrations
        </h2>
      </div>
      {query.isError ? (
        <p role="alert" className="text-xs">
          Couldn’t load integrations.{" "}
          <button className="underline" onClick={() => void query.refetch()}>
            Retry
          </button>
        </p>
      ) : query.isPending ? (
        <div
          aria-label="Loading integrations"
          className="h-80 rounded-lg bg-foreground/5 motion-safe:animate-pulse"
        />
      ) : (
        <div className="space-y-8">
          <section>
            <h2 className="text-sm font-medium tracking-tight">
              Email providers
            </h2>
            {!primary && (
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                Connect a provider to send emails from your own address.
              </p>
            )}
            <ul className="mt-4 divide-y rounded-lg border">
              {ordered.map(row)}
            </ul>
          </section>
          <section>
            <h2 className="mb-4 text-sm font-medium tracking-tight">
              Event sources
            </h2>
            <ul className="rounded-lg border">{row("stripe")}</ul>
          </section>
        </div>
      )}
      {selected && (
        <IntegrationPanel
          type={selected}
          environment={environment}
          environmentName={current?.name}
          item={connected.get(selected)}
          primary={selected === primary}
          refresh={refresh}
          close={() => setSelected(undefined)}
        />
      )}
    </>
  );
}
