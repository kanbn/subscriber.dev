// Adapted from shadcn/ui Chart (MIT), https://ui.shadcn.com/docs/components/chart
"use client";

import type { TooltipContentProps } from "recharts";
import * as React from "react";
import * as RechartsPrimitive from "recharts";
import { twMerge as cn } from "tailwind-merge";

const INITIAL_DIMENSION = { width: 320, height: 200 } as const;
export type ChartConfig = Record<string, { label: string; color: string }>;

interface ChartContextProps {
  config: ChartConfig;
}

const ChartContext = React.createContext<ChartContextProps | null>(null);

function useChart() {
  const context = React.useContext(ChartContext);

  if (!context) {
    throw new Error("useChart must be used within a <ChartContainer />");
  }

  return context;
}

function ChartContainer({
  id,
  className,
  children,
  config,
  initialDimension = INITIAL_DIMENSION,
  style,
  ...props
}: React.ComponentProps<"div"> & {
  config: ChartConfig;
  children: React.ComponentProps<
    typeof RechartsPrimitive.ResponsiveContainer
  >["children"];
  initialDimension?: {
    width: number;
    height: number;
  };
}) {
  const colors = Object.fromEntries(
    Object.entries(config).map(([key, item]) => ["--color-" + key, item.color]),
  );
  const uniqueId = React.useId();
  const chartId = `chart-${id ?? uniqueId.replace(/:/g, "")}`;

  return (
    <ChartContext.Provider value={{ config }}>
      <div
        data-slot="chart"
        data-chart={chartId}
        className={cn(
          "[&_.recharts-radial-bar-background-sector]:fill-muted [&_.recharts-rectangle.recharts-tooltip-cursor]:fill-muted flex aspect-video justify-center text-xs [&_.recharts-cartesian-axis-tick_text]:fill-muted-foreground [&_.recharts-cartesian-grid_line[stroke='#ccc']]:stroke-border/50 [&_.recharts-curve.recharts-tooltip-cursor]:stroke-border [&_.recharts-dot[stroke='#fff']]:stroke-transparent [&_.recharts-layer]:outline-hidden [&_.recharts-polar-grid_[stroke='#ccc']]:stroke-border [&_.recharts-reference-line_[stroke='#ccc']]:stroke-border [&_.recharts-sector]:outline-hidden [&_.recharts-sector[stroke='#fff']]:stroke-transparent [&_.recharts-surface]:outline-hidden",
          className,
        )}
        style={{ ...colors, ...style }}
        {...props}
      >
        <RechartsPrimitive.ResponsiveContainer
          initialDimension={initialDimension}
        >
          {children}
        </RechartsPrimitive.ResponsiveContainer>
      </div>
    </ChartContext.Provider>
  );
}

const ChartTooltip = RechartsPrimitive.Tooltip;

function ChartTooltipContent({ active, payload, label }: TooltipContentProps) {
  const { config } = useChart();
  if (!active || !payload.length) return null;
  return (
    <div className="grid min-w-36 gap-1.5 rounded-lg border border-border/50 bg-background px-3 py-2 text-xs shadow-lg">
      <div className="font-medium">{label}</div>
      {payload.map((item) => {
        const key = String(item.dataKey);
        const metric = config[key];
        if (!metric) return null;
        return (
          <div key={key} className="flex items-center gap-2">
            <span
              className="size-2.5 rounded-[2px]"
              style={{ backgroundColor: metric.color }}
            />
            <span className="text-muted-foreground">{metric.label}</span>
            <span className="ml-auto font-medium tabular-nums">
              {item.value?.toLocaleString()}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export { ChartContainer, ChartTooltip, ChartTooltipContent };
