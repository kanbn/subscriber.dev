import {
  Listbox,
  ListboxButton,
  ListboxOption,
  ListboxOptions,
} from "@headlessui/react";
import { useId, useState } from "react";
import { TbCheck, TbChevronDown } from "react-icons/tb";
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts";

import type {
  DashboardAnalyticsDto,
  GetDashboardAnalyticsChannel,
} from "@subscriber.dev/api-client/hooks";

import type { ChartConfig } from "./ui/chart";
import { monoStack } from "./Marketing";
import { menuContentClass, menuItemClass } from "./menuStyles";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "./ui/chart";

const metricColors = {
  sent: "#10B981",
  unsubscribed: "#D4A362",
  failed: "#D47B82",
} as const;

const series = [
  { key: "sent", label: "Sent", color: metricColors.sent },
  {
    key: "unsubscribed",
    label: "Unsubscribed",
    color: metricColors.unsubscribed,
  },
  { key: "failed", label: "Failed", color: metricColors.failed },
  { key: "bounced", label: "Bounced", color: "#8B7CF6" },
  { key: "skipped", label: "Skipped", color: "var(--color-slate-400)" },
] as const;
type Metric = (typeof series)[number]["key"];
const config = Object.fromEntries(
  series.map(({ key, label, color }) => [key, { label, color }]),
) satisfies ChartConfig;
const date = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
export function SendActivity({
  channel,
  activity,
}: {
  activity: DashboardAnalyticsDto["activity"] | undefined;
  channel: GetDashboardAnalyticsChannel;
}) {
  const [selected, setSelected] = useState<Metric[]>(["sent"]);
  const gradient = useId();
  if (!activity)
    return (
      <div className="h-72 rounded-lg border bg-foreground/5 motion-safe:animate-pulse" />
    );
  const data = activity.map((row) => ({
    ...row,
    date: date.format(Date.parse(row.day)),
  }));
  const outcomes = series.filter(
    ({ key }) =>
      channel === "email" || (key !== "bounced" && key !== "unsubscribed"),
  );
  const visible = outcomes.filter((s) => selected.includes(s.key));
  const singleTrackedDay =
    activity.filter((row) => row.unsubscribed !== null).length === 1;
  const hasActivity = activity.some((row) =>
    visible.some(({ key }) => (row[key] ?? 0) > 0),
  );
  return (
    <section>
      <div className="mb-4 flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium tracking-tight">
          {channel === "email" ? "Email" : "Webhook"} activity
        </h2>
        <Listbox multiple value={selected} onChange={setSelected}>
          <ListboxButton className="flex items-center gap-3 rounded-md border bg-background px-2.5 py-1 text-xs hover:border-foreground/30 focus-visible:ring-2 focus-visible:ring-foreground/30 data-open:border-foreground/30">
            Filter
            <TbChevronDown
              aria-hidden="true"
              size={14}
              className="text-muted-foreground"
            />
          </ListboxButton>
          <ListboxOptions
            anchor={{ to: "bottom end", gap: 4 }}
            style={{ fontFamily: monoStack }}
            className={menuContentClass + " w-44!"}
          >
            {outcomes.map(({ key, label, color }) => (
              <ListboxOption
                key={key}
                value={key}
                disabled={selected.length === 1 && selected[0] === key}
                className={menuItemClass + " group text-xs!"}
              >
                <span
                  className="size-2 rounded-full"
                  style={{ backgroundColor: color }}
                />
                {label}
                <TbCheck
                  aria-hidden="true"
                  size={14}
                  className="invisible ml-auto group-data-selected:visible"
                />
              </ListboxOption>
            ))}
          </ListboxOptions>
        </Listbox>
      </div>
      <div className="rounded-lg border p-4 sm:p-5">
        {!hasActivity ? (
          <p className="grid h-48 place-items-center text-center text-xs text-muted-foreground">
            No activity for the selected outcomes in this period.
          </p>
        ) : (
          <ChartContainer
            config={config}
            className="aspect-auto h-56 w-full text-[11px]"
          >
            <AreaChart
              accessibilityLayer
              data={data}
              margin={{ top: 8, right: 20, left: 0, bottom: 4 }}
            >
              <defs>
                <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
                  <stop
                    offset="0%"
                    stopColor="var(--color-sent)"
                    stopOpacity={0.12}
                  />
                  <stop
                    offset="100%"
                    stopColor="var(--color-sent)"
                    stopOpacity={0}
                  />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} strokeDasharray="3 3" />
              <XAxis
                dataKey="date"
                axisLine={false}
                tickLine={false}
                tickMargin={10}
                minTickGap={36}
                interval="preserveStartEnd"
              />
              <YAxis
                width="auto"
                allowDecimals={false}
                axisLine={false}
                tickLine={false}
                tickMargin={10}
              />
              <ChartTooltip
                content={(props) => (
                  <ChartTooltipContent
                    {...props}
                    label={`${props.label} UTC`}
                  />
                )}
                isAnimationActive={false}
              />
              {visible.map(({ key }) => (
                <Area
                  key={key}
                  dataKey={key}
                  type="monotone"
                  stroke={`var(--color-${key})`}
                  strokeWidth={2}
                  fill={key === "sent" ? `url(#${gradient})` : "none"}
                  fillOpacity={1}
                  dot={
                    key === "unsubscribed" && singleTrackedDay
                      ? { r: 3, fill: "var(--color-unsubscribed)" }
                      : false
                  }
                  activeDot={{ r: 3 }}
                  isAnimationActive={false}
                />
              ))}
            </AreaChart>
          </ChartContainer>
        )}
      </div>
    </section>
  );
}

export function Sparkline({
  activity,
  metric,
}: Pick<DashboardAnalyticsDto, "activity"> & {
  metric: "subscriberTotal" | keyof typeof metricColors;
}) {
  const gradient = useId();
  // Anchor weeks to today. Average daily volume so a partial week stays comparable.
  const interval = activity.length > 30 ? 7 : 1;
  const points: { value: number | null }[] = [];
  for (let end = activity.length; end > 0; end -= interval) {
    const group = activity
      .slice(Math.max(0, end - interval), end)
      .filter((row) => row[metric] !== null);
    const value =
      metric === "subscriberTotal"
        ? group.at(-1)?.subscriberTotal
        : group.length
          ? group.reduce((sum, row) => sum + (row[metric] ?? 0), 0) /
            group.length
          : null;
    if (value !== undefined) points.unshift({ value });
  }
  if (
    new Set(points.map((p) => p.value).filter((value) => value !== null)).size <
    2
  )
    return null;
  const color =
    metric === "subscriberTotal" ? metricColors.sent : metricColors[metric];
  return (
    <ChartContainer
      aria-hidden="true"
      className="pointer-events-none aspect-auto h-8 w-20 max-w-[45%]"
      initialDimension={{ width: 80, height: 32 }}
      config={{ trend: { color, label: metric } }}
    >
      <AreaChart
        data={points}
        accessibilityLayer={false}
        margin={{ top: 2, right: 1, left: 1, bottom: 1 }}
      >
        <defs>
          <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.16} />
            <stop offset="100%" stopColor={color} stopOpacity={0} />
          </linearGradient>
        </defs>
        <YAxis
          hide
          domain={[metric === "subscriberTotal" ? "dataMin" : 0, "dataMax"]}
        />
        <Area
          type="monotone"
          dataKey="value"
          stroke={color}
          strokeWidth={1.5}
          fill={`url(#${gradient})`}
          fillOpacity={1}
          dot={false}
          activeDot={false}
          isAnimationActive={false}
        />
      </AreaChart>
    </ChartContainer>
  );
}
