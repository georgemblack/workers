import { ChartPalette, Tabs, TimeseriesChart } from "@cloudflare/kumo";
import { useQuery } from "@tanstack/react-query";
import { LineChart } from "echarts/charts";
import {
  AriaComponent,
  GridComponent,
  MarkLineComponent,
  TooltipComponent,
} from "echarts/components";
// Kumo's chart takes the whole ECharts core object.
// oxlint-disable-next-line import/no-namespace
import * as echarts from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import { useState } from "react";
import { api, keys } from "../api";
import type { HistoryRange } from "../api";
import { price as formatPrice, when } from "../format";
import { useDarkMode } from "./shared";

// Only the parts of ECharts the price chart uses, to keep the download small.
echarts.use([
  LineChart,
  GridComponent,
  TooltipComponent,
  MarkLineComponent,
  AriaComponent,
  CanvasRenderer,
]);

const RANGES = [
  { value: "1d", label: "1D" },
  { value: "1w", label: "1W" },
  { value: "1m", label: "1M" },
  { value: "all", label: "All" },
];

function isRange(value: string): value is HistoryRange {
  return RANGES.some((r) => r.value === value);
}

// The Black Market's price over time, with the hidden trend line beside it.
// (Only you see the trend line; it's what the price keeps coming back to.)
export function PriceChart() {
  const [range, setRange] = useState<HistoryRange>("1w");
  const dark = useDarkMode();
  const { data, isPending } = useQuery({
    queryKey: keys.history(range),
    queryFn: () => api.history(range),
  });
  const points = data?.points ?? [];
  // Kumo's chart always starts the price axis at 0, which flattens every move.
  // It does stretch the axis to fit threshold lines, so an invisible one just
  // under the lowest price makes the axis start there instead.
  const lowest = Math.min(...points.flatMap((p) => [p.price, p.trend]));
  const floor = Number.isFinite(lowest)
    ? [{ value: lowest * 0.95, color: "transparent" }]
    : undefined;

  const series = [
    {
      name: "Price",
      color: ChartPalette.categorical(0, dark),
      data: points.map((p): [number, number] => [p.at, p.price]),
    },
    {
      name: "Hidden trend",
      color: ChartPalette.semantic("Neutral", dark),
      data: points.map((p): [number, number] => [p.at, p.trend]),
    },
  ];

  return (
    <div className="grid gap-2">
      <Tabs
        size="sm"
        tabs={RANGES}
        value={range}
        onValueChange={(next) => isRange(next) && setRange(next)}
      />
      <TimeseriesChart
        echarts={echarts}
        isDarkMode={dark}
        data={series}
        height={220}
        thresholds={floor}
        loading={isPending}
        yAxisTickCount={4}
        xAxisTickCount={4}
        xAxisTickFormat={(ms) =>
          new Intl.DateTimeFormat(undefined, {
            timeZone: "America/Chicago",
            ...(range === "1d" ? { hour: "numeric" } : { month: "short", day: "numeric" }),
          }).format(ms)
        }
        yAxisTickFormat={(v) => v.toFixed(v >= 100 ? 0 : 1)}
        tooltipValueFormat={formatPrice}
        tooltipTimestampFormat={when}
        ariaDescription="Black Market share price over time, with the hidden trend line."
      />
    </div>
  );
}
