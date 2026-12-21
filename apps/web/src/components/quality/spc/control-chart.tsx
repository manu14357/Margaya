import { type KeyboardEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import ChartTooltip, {
  ChartAnnouncer,
  type ChartReadout,
} from "@/components/charts/chart-tooltip";
import { useElementSize } from "@/hooks/use-element-size";
import { labelStride, visibleLabelIndexes } from "@/lib/charts/bar-layout";
import { chartIndexOf, chartKeyTarget } from "@/lib/charts/navigation";
import { linearScale } from "@/lib/charts/scale";
import { SINGLE_SERIES_COLOR } from "@/lib/charts/series-colors";
import { cn } from "@/lib/cn";
import {
  type ControlPoint,
  controlDomain,
  domainTicks,
  stepPath,
} from "./control-layout";

export type ControlSignal = "outside" | "run" | null;

export type ControlChartPoint = ControlPoint & {
  key: string;
  /** Under the axis and as the readout's heading: the lot's number. */
  label: string;
  /** Beside the lot in the readout: when it was measured. */
  detail: string;
  signal: ControlSignal;
  /** Why the point is marked, in words. */
  signalText: string | null;
};

type Props = {
  points: readonly ControlChartPoint[];
  center: number;
  /** What one point is ("Mean of the lot", "Range"). */
  valueLabel: string;
  centerLabel: string;
  format: (value: number) => string;
  ariaLabel: string;
  height?: number;
};

const CHAR_WIDTH = 6.5;
const GAP = 6;
/** From here on there is room for names beside the limit lines. */
const WIDE = 520;

/**
 * One control chart: the points in order, the mean, and both limits as
 * dashed lines named at their right end. Points that need a look carry a
 * shape of their own, and the readout says why.
 */
export function ControlChart({
  points,
  center,
  valueLabel,
  centerLabel,
  format,
  ariaLabel,
  height = 220,
}: Props) {
  const { t } = useTranslation();
  const { ref, width } = useElementSize();
  const [active, setActive] = useState<number | null>(null);
  const last = points.at(-1);
  if (!last) return null;

  const [low, high] = controlDomain(points, center);
  const ticks = domainTicks(low, high);
  const domain = [
    Math.min(low, ticks[0] ?? low),
    Math.max(high, ticks.at(-1) ?? high),
  ] as const;
  const tickLabels = ticks.map(format);
  const wide = width >= WIDE;
  const lines = [
    { key: "upper", value: last.upper, name: t("quality:spc.upperLimit") },
    { key: "center", value: center, name: centerLabel },
    { key: "lower", value: last.lower, name: t("quality:spc.lowerLimit") },
  ].map((line) => ({
    ...line,
    text: wide ? `${line.name} ${format(line.value)}` : format(line.value),
  }));
  const room = (texts: readonly string[]) =>
    Math.ceil(Math.max(...texts.map(({ length }) => length)) * CHAR_WIDTH);
  const left = room(tickLabels) + GAP + 2;
  const right = room(lines.map(({ text }) => text)) + GAP + 2;
  const plot = {
    x: left,
    y: 10,
    width: Math.max(width - left - right, 1),
    height: Math.max(height - 10 - 24, 1),
  };
  const bottom = plot.y + plot.height;
  const slot = plot.width / points.length;
  const xOf = (index: number) => plot.x + slot * (index + 0.5);
  const yOf = linearScale(domain, [bottom, plot.y]);
  const edges = [plot.x, plot.x + plot.width] as const;
  const labelWidth = Math.max(...points.map(({ label }) => label.length));
  const shown = visibleLabelIndexes(
    points.length,
    labelStride(slot, labelWidth * CHAR_WIDTH, 10),
  );
  // Labels leave their line only when two would touch.
  const labelY: number[] = [];
  for (const { value } of lines) {
    const above = labelY.at(-1);
    labelY.push(
      above === undefined ? yOf(value) : Math.max(yOf(value), above + 13),
    );
  }
  const path = points
    .flatMap((point, index) =>
      point.value === null ? [] : [`${xOf(index)},${yOf(point.value)}`],
    )
    .map((position, index) => `${index === 0 ? "M" : "L"}${position}`)
    .join(" ");

  const activeIndex = active !== null && active < points.length ? active : null;
  const point = activeIndex === null ? undefined : points[activeIndex];
  const readout: ChartReadout | null = point
    ? {
        title: `${point.label} · ${point.detail}`,
        rows: [
          {
            key: "value",
            label: valueLabel,
            value: point.value === null ? "–" : format(point.value),
            color: SINGLE_SERIES_COLOR,
          },
          {
            key: "upper",
            label: t("quality:spc.upperLimit"),
            value: format(point.upper),
          },
          { key: "center", label: centerLabel, value: format(center) },
          {
            key: "lower",
            label: t("quality:spc.lowerLimit"),
            value: format(point.lower),
          },
          ...(point.signalText
            ? [{ key: "signal", label: point.signalText, value: "" }]
            : []),
        ],
      }
    : null;
  const onKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    const next = chartKeyTarget(event.key, active, points.length, "horizontal");
    if (next === undefined) return;
    event.preventDefault();
    setActive(next);
  };

  return (
    <div ref={ref} className="relative w-full" style={{ height }}>
      <svg
        role="img"
        aria-label={ariaLabel}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the chart is one tab stop; arrow keys move between its points
        tabIndex={0}
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        className="block overflow-visible rounded-sm outline-none focus-visible:outline-2 focus-visible:outline-ring/50 focus-visible:outline-offset-2"
        onKeyDown={onKeyDown}
        onFocus={() => setActive((current) => current ?? 0)}
        onBlur={() => setActive(null)}
        onMouseMove={(event) => setActive(chartIndexOf(event.target))}
        onMouseLeave={() => setActive(null)}
      >
        {ticks.map((tick, index) => {
          const y = Math.round(yOf(tick)) + 0.5;
          return (
            <g key={tick}>
              <line
                x1={edges[0]}
                x2={edges[1]}
                y1={y}
                y2={y}
                className="stroke-border/60"
                strokeWidth={1}
              />
              <text
                x={plot.x - GAP}
                y={y}
                textAnchor="end"
                dominantBaseline="middle"
                className="fill-muted-foreground text-[11px] tabular-nums"
              >
                {tickLabels[index]}
              </text>
            </g>
          );
        })}
        {shown.map((index) => (
          <text
            key={points[index]?.key}
            x={xOf(index)}
            y={bottom + 16}
            textAnchor="middle"
            className="fill-muted-foreground text-[11px]"
          >
            {points[index]?.label}
          </text>
        ))}
        {(["upper", "lower"] as const).map((side) => (
          <path
            key={side}
            data-control-limit={side}
            d={stepPath(
              points.map((entry) => entry[side]),
              xOf,
              yOf,
              edges,
            )}
            fill="none"
            strokeWidth={1.5}
            strokeDasharray="6 4"
            className="stroke-muted-foreground"
          />
        ))}
        <line
          x1={edges[0]}
          x2={edges[1]}
          y1={yOf(center)}
          y2={yOf(center)}
          strokeWidth={1.5}
          className="stroke-muted-foreground/50"
        />
        {lines.map((line, index) => (
          <text
            key={line.key}
            x={edges[1] + GAP}
            y={labelY[index]}
            dominantBaseline="middle"
            className="fill-muted-foreground text-[11px] tabular-nums"
          >
            {line.text}
          </text>
        ))}
        {activeIndex !== null && (
          <line
            x1={xOf(activeIndex)}
            x2={xOf(activeIndex)}
            y1={plot.y}
            y2={bottom}
            className="stroke-muted-foreground/60"
            strokeWidth={1}
          />
        )}
        <path
          d={path}
          fill="none"
          strokeWidth={2}
          strokeLinejoin="round"
          strokeLinecap="round"
          className={SINGLE_SERIES_COLOR.stroke}
        />
        {points.map((entry, index) =>
          entry.value === null ? null : (
            <ControlMarker
              key={entry.key}
              x={xOf(index)}
              y={yOf(entry.value)}
              signal={entry.signal}
              active={index === activeIndex}
              dense={slot < 10}
            />
          ),
        )}
        {points.map((entry, index) => (
          <rect
            key={entry.key}
            data-chart-index={index}
            x={plot.x + slot * index}
            y={plot.y}
            width={slot}
            height={plot.height}
            fill="transparent"
          />
        ))}
      </svg>
      {readout && point && activeIndex !== null && (
        <ChartTooltip
          readout={readout}
          anchor={{
            x: xOf(activeIndex),
            y: point.value === null ? plot.y : yOf(point.value),
          }}
          bounds={{ width, height }}
          placement="side"
          swatch="line"
        />
      )}
      <ChartAnnouncer readout={readout} />
    </div>
  );
}

/** A diamond beyond a limit, a ring in a run, a dot otherwise. */
export function ControlMarker({
  x,
  y,
  signal,
  active = false,
  dense = false,
}: {
  x: number;
  y: number;
  signal: ControlSignal;
  active?: boolean;
  /** Many points close together: plain ones show only while pointed at. */
  dense?: boolean;
}) {
  if (signal === "outside") {
    return (
      <path
        data-control-signal="outside"
        d={`M${x},${y - 6} L${x + 6},${y} L${x},${y + 6} L${x - 6},${y} Z`}
        strokeWidth={2}
        className="fill-destructive stroke-background"
      />
    );
  }
  if (signal === "run") {
    return (
      <circle
        data-control-signal="run"
        cx={x}
        cy={y}
        r={4.5}
        strokeWidth={2.5}
        className="fill-background stroke-warning"
      />
    );
  }
  if (dense && !active) return null;
  return (
    <circle
      cx={x}
      cy={y}
      r={4}
      strokeWidth={2}
      className={cn("stroke-background", SINGLE_SERIES_COLOR.fill)}
    />
  );
}
