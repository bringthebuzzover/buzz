/**
 * Inline SVG dual-series chart for engagement and reach over time. No external
 * chart library.
 *
 * Pen panel: range toggle in the header, dotted paper-09 grid, engagement as a
 * yellow line and reach as a pink line, each with a dotted fill beneath it, and
 * a hover tooltip carrying both values. Engagement reads off the left axis and
 * reach off the right one, because the reach total runs several times larger and
 * a shared axis would flatten the engagement line into the baseline.
 *
 * Both series are cumulative (the API sums to each bucket's end), so the curve
 * rises and the last point matches the KPI tiles above it.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import type { EngagementTimeSeriesPoint } from "../../types/metrics";
import { pulse } from "../../theme/palette";
import { TEXT } from "../../theme/tokens";
import { cn } from "../../theme/cn";
import { Card, CardHeader } from "../ui/Card";
import { SegmentedControl } from "../ui/SegmentedControl";
import { StatePanel } from "../ui/StatePanel";
import type { EngagementRange } from "./engagementRanges";

type EngagementOverTimeChartProps = {
  points: readonly EngagementTimeSeriesPoint[];
  range: EngagementRange;
  onRangeChange: (next: EngagementRange) => void;
  /** A range change is in flight; the previous series stays on screen. */
  isFetching?: boolean;
};

const WIDTH = 720;
const HEIGHT = 240;
// Bottom padding holds the x-axis date labels inside the viewBox; without it
// they render below y=240 and get clipped by the SVG box.
const PADDING = { top: 16, right: 56, bottom: 26, left: 56 };
const INNER_WIDTH = WIDTH - PADDING.left - PADDING.right;
const INNER_HEIGHT = HEIGHT - PADDING.top - PADDING.bottom;

// Dotted-fill tuning, matching the Pulse Black kit's chart.
const DOT_STEP = 6;
const DOT_RADIUS = 1.15;
const DOT_TOP_OPACITY = 0.7;
const DOT_MIN_OPACITY = 0.15;

const RANGE_OPTIONS = [
  { id: "week" as const, label: "Week" },
  { id: "month" as const, label: "Month" },
  { id: "year" as const, label: "Year" },
];

/**
 * Axis and header label. Add the year when the span crosses a calendar year
 * (otherwise a 365-day Year view reads "Dec 27 → Nov 27", backwards) or when
 * the date is not in the current year, so a brand whose latest post is old
 * doesn't look like it reports this year.
 */
function formatRangeDate(ms: number, withYear: boolean): string {
  return new Date(ms).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(withYear ? { year: "numeric" as const } : {}),
  });
}

/** Point labels (tooltip, screen-reader table) follow the same rule as the header. */
function formatPointDate(ms: number, withYear: boolean): string {
  return formatRangeDate(ms, withYear || new Date(ms).getFullYear() !== new Date().getFullYear());
}

function niceMax(maxValue: number): number {
  if (maxValue <= 0) return 10;
  const exponent = Math.floor(Math.log10(maxValue));
  const fraction = maxValue / Math.pow(10, exponent);
  let nice: number;
  if (fraction <= 1) nice = 1;
  else if (fraction <= 2) nice = 2;
  else if (fraction <= 5) nice = 5;
  else nice = 10;
  return nice * Math.pow(10, exponent);
}

function yFor(value: number, max: number): number {
  // SVG y grows downward, so a larger metric lands at a smaller y and is drawn
  // higher on the screen. Comparing two results of this function compares
  // screen position, not the metrics.
  return PADDING.top + (1 - value / max) * INNER_HEIGHT;
}

function buildPath(xs: number[], ys: number[]): string {
  return ys.map((y, i) => `${i === 0 ? "M" : "L"} ${xs[i]} ${y}`).join(" ");
}

type Dot = { x: number; y: number; opacity: number; color: string };

/**
 * The dotted fill, ported from the Pulse Black kit's `makeExclusiveDots`.
 *
 * `engagementYs` and `reachYs` are SVG y coordinates from `yFor`, not the
 * metric values. SVG y grows downward, so the smaller coordinate is the line
 * drawn higher on the screen. Each series is scaled to its own axis, so the
 * smaller metric can be the higher line: `engagementY < reachY` says where the
 * line sits, not which number is bigger.
 *
 * Each column is split so the two fills never paint the same dot:
 *   - between the lines, from the higher line down to the lower one: the colour
 *     of the line drawn higher
 *   - from the lower line down to the baseline: the colour of the line drawn
 *     lower
 * A repeating tile cannot do this, because the split moves with the curves.
 *
 * Opacity fades from the higher line down to the baseline, so the fill reads as
 * light coming off each series instead of a flat block.
 */
function makeExclusiveDots(xs: number[], engagementYs: number[], reachYs: number[]): Dot[] {
  const dots: Dot[] = [];
  if (xs.length < 2) return dots;

  // Interpolate a series at an arbitrary x, so dots sit on the line even
  // between sampled points.
  const at = (ys: number[], x: number): number => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[xs.length - 1]) return ys[ys.length - 1];
    const i = Math.max(0, xs.findIndex((px) => px > x) - 1);
    const span = xs[i + 1] - xs[i] || 1;
    const t = (x - xs[i]) / span;
    return ys[i] * (1 - t) + ys[i + 1] * t;
  };

  for (let x = PADDING.left; x <= WIDTH - PADDING.right; x += DOT_STEP) {
    const engagementY = at(engagementYs, x);
    const reachY = at(reachYs, x);
    // Smaller y is higher on the screen. `top`/`bottom` would read as metric
    // rank, which is the opposite of what these are.
    const higherLine = Math.min(engagementY, reachY);
    const lowerLine = Math.max(engagementY, reachY);
    const engagementDrawnHigher = engagementY < reachY;
    const baseline = PADDING.top + INNER_HEIGHT;

    for (let y = baseline; y >= higherLine; y -= DOT_STEP) {
      // Above the lower line is the gap under the higher line: that line's
      // colour. At and below the lower line, only that line still has fill.
      const betweenTheLines = y < lowerLine;
      const color = betweenTheLines
        ? engagementDrawnHigher
          ? pulse.yellow
          : pulse.pink
        : engagementDrawnHigher
          ? pulse.pink
          : pulse.yellow;
      const falloff = Math.max(0, 1 - (y - higherLine) / Math.max(1, baseline - higherLine));
      dots.push({
        x,
        y,
        color,
        opacity: DOT_MIN_OPACITY + (DOT_TOP_OPACITY - DOT_MIN_OPACITY) * Math.pow(falloff, 1.25),
      });
    }
  }
  return dots;
}

export default function EngagementOverTimeChart({
  points,
  range,
  onRangeChange,
  isFetching = false,
}: EngagementOverTimeChartProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    setHoverIdx(null);
  }, [range, points.length]);

  const chart = useMemo(() => {
    if (points.length === 0) return null;
    // Buckets are evenly spaced in time, so index spacing keeps ticks even and
    // avoids a crowded first point when the window starts mid-bucket.
    const xs = points.map(
      (_, i) =>
        PADDING.left + (points.length === 1 ? INNER_WIDTH : (i / (points.length - 1)) * INNER_WIDTH),
    );
    const engagementMax = niceMax(
      points.reduce((acc, p) => Math.max(acc, p.engagement), 0),
    );
    // `reach` is recent on this endpoint and can be absent from a cached
    // response or an older API during a rolling deploy; treat it as zero rather
    // than letting undefined flow into the scale maths.
    const reachOf = (p: EngagementTimeSeriesPoint) => p.reach ?? 0;
    const reachMax = niceMax(points.reduce((acc, p) => Math.max(acc, reachOf(p)), 0));
    const engagementYs = points.map((p) => yFor(p.engagement, engagementMax));
    const reachYs = points.map((p) => yFor(reachOf(p), reachMax));
    const engagementLine = buildPath(xs, engagementYs);
    const dots = makeExclusiveDots(xs, engagementYs, reachYs);
    // A span that crosses a calendar year can't be labelled "Dec 27 → Nov 27"
    // without reading backwards, so those labels carry the year.
    const spansYears =
      new Date(points[0].timestamp).getFullYear() !==
      new Date(points[points.length - 1].timestamp).getFullYear();
    return {
      xs,
      engagementYs,
      reachYs,
      engagementLine,
      reachLine: buildPath(xs, reachYs),
      dots,
      engagementMax,
      reachMax,
      spansYears,
    };
  }, [points]);

  function handlePointerMove(event: ReactPointerEvent<SVGSVGElement>) {
    const node = svgRef.current;
    if (!node || points.length === 0) return;
    const rect = node.getBoundingClientRect();
    if (rect.width === 0) return;
    // Map the pointer into viewBox units, then pick the nearest point rather
    // than requiring a hit box on each dot — one gesture, every point reachable.
    const x = ((event.clientX - rect.left) / rect.width) * WIDTH;
    const ratio = Math.min(1, Math.max(0, (x - PADDING.left) / INNER_WIDTH));
    setHoverIdx(Math.round(ratio * (points.length - 1)));
  }

  const header = (
    <CardHeader
      title="Engagement and reach over time"
      description={
        chart
          ? `Cumulative total, ${formatRangeDate(points[0].timestamp, chart.spansYears)} → ${formatRangeDate(
              points[points.length - 1].timestamp,
              chart.spansYears,
            )}`
          : "Cumulative total to date"
      }
      actions={
        // Not `disabled` while fetching: disabling the segment a keyboard user
        // just arrowed to drops focus to <body>, and the next arrow key never
        // reaches the group. `keepPreviousData` already keeps the old curve on
        // screen, and `aria-busy` conveys the in-flight state without stealing
        // focus.
        <div aria-busy={isFetching}>
          <SegmentedControl
            label="Chart range"
            options={RANGE_OPTIONS}
            value={range}
            onChange={onRangeChange}
          />
        </div>
      }
      className="mb-5"
    />
  );

  if (!chart || points.length === 0) {
    return (
      <Card kind="panel" pad="card">
        {header}
        <StatePanel>
          No engagement data yet — once posts are linked, you&apos;ll see the trend here.
        </StatePanel>
      </Card>
    );
  }

  const hovered = hoverIdx == null ? null : points[hoverIdx];
  const engagementTicks = [0, chart.engagementMax / 2, chart.engagementMax];
  const reachTicks = [0, chart.reachMax / 2, chart.reachMax];
  // Three date labels only: start, middle, end. More crowd the axis at 720 units.
  const xLabelIdx = [0, Math.floor((points.length - 1) / 2), points.length - 1].filter(
    (value, index, all) => all.indexOf(value) === index,
  );

  return (
    <Card kind="panel" pad="card" className="flex h-full flex-col">
      {header}

      <div className={cn("mb-4 flex flex-wrap items-center gap-5", TEXT.meta)}>
        <span className="inline-flex items-center gap-2">
          <span aria-hidden className="size-2 rounded-full bg-accent" />
          Engagement
        </span>
        <span className="inline-flex items-center gap-2">
          <span aria-hidden className="size-2 rounded-full bg-buzz-pink" />
          Reach
        </span>
      </div>

      <div className="relative flex flex-1 flex-col justify-center">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          className="h-60 w-full touch-pan-y"
          role="img"
          aria-label="Engagement and reach over time, cumulative. The table below lists every point."
          onPointerMove={handlePointerMove}
          onPointerDown={handlePointerMove}
          onPointerLeave={() => setHoverIdx(null)}
        >
          {engagementTicks.map((tick, i) => {
            const y = yFor(tick, chart.engagementMax);
            return (
              <g key={`grid-${i}`}>
                <line
                  x1={PADDING.left}
                  x2={WIDTH - PADDING.right}
                  y1={y}
                  y2={y}
                  stroke={tick === 0 ? pulse.paper52 : pulse.paper09}
                  strokeDasharray="3 6"
                />
                <text
                  x={PADDING.left - 8}
                  y={y}
                  textAnchor="end"
                  dominantBaseline="middle"
                  className="fill-quiet text-buzzMicro"
                >
                  {Math.round(tick).toLocaleString()}
                </text>
              </g>
            );
          })}

          {/* Right axis: reach. Same grid lines, labelled on the outer edge. */}
          {reachTicks.map((tick, i) => (
            <text
              key={`reach-tick-${i}`}
              x={WIDTH - PADDING.right + 8}
              y={yFor(tick, chart.reachMax)}
              textAnchor="start"
              dominantBaseline="middle"
              className="fill-quiet text-buzzMicro"
            >
              {Math.round(tick).toLocaleString()}
            </text>
          ))}

          {xLabelIdx.map((index) => (
            <text
              key={`x-${index}`}
              x={chart.xs[index]}
              y={PADDING.top + INNER_HEIGHT + 16}
              textAnchor={
                points.length === 1
                  ? "end"
                  : index === 0
                    ? "start"
                    : index === points.length - 1
                      ? "end"
                      : "middle"
              }
              className="fill-quiet text-buzzMicro"
            >
              {formatRangeDate(points[index].timestamp, chart.spansYears)}
            </text>
          ))}

          {/* Painted first so both lines stay legible on top of the fill. */}
          <g aria-hidden pointerEvents="none">
            {chart.dots.map((dot, i) => (
              <circle
                key={i}
                cx={dot.x}
                cy={dot.y}
                r={DOT_RADIUS}
                fill={dot.color}
                opacity={dot.opacity}
              />
            ))}
          </g>
          <path
            d={chart.reachLine}
            fill="none"
            stroke={pulse.pink}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d={chart.engagementLine}
            fill="none"
            stroke={pulse.yellow}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {hovered && hoverIdx != null ? (
            <g>
              <line
                x1={chart.xs[hoverIdx]}
                x2={chart.xs[hoverIdx]}
                y1={PADDING.top}
                y2={PADDING.top + INNER_HEIGHT}
                stroke={pulse.paper30}
                strokeDasharray="3 3"
              />
              <circle
                cx={chart.xs[hoverIdx]}
                cy={chart.reachYs[hoverIdx]}
                r={4}
                fill={pulse.pink}
                stroke={pulse.inkRaised}
                strokeWidth={2}
              />
              <circle
                cx={chart.xs[hoverIdx]}
                cy={chart.engagementYs[hoverIdx]}
                r={4}
                fill={pulse.yellow}
                stroke={pulse.inkRaised}
                strokeWidth={2}
              />
            </g>
          ) : null}
        </svg>

        {hovered && hoverIdx != null ? (
          <div
            className="pointer-events-none absolute top-0 w-[170px] -translate-x-1/2 rounded-buzzCard border border-line bg-surface-pop p-3 shadow-buzz"
            style={{
              left: `${Math.max(16, Math.min(84, (chart.xs[hoverIdx] / WIDTH) * 100))}%`,
            }}
          >
            <p className={cn("mb-2 text-quiet", TEXT.micro)}>
              {formatPointDate(hovered.timestamp, chart.spansYears)}
            </p>
            <div className={cn("flex justify-between gap-2", TEXT.micro)}>
              <span className="inline-flex items-center gap-1.5 text-muted">
                <span aria-hidden className="size-1.5 rounded-full bg-accent" />
                Engagement
              </span>
              <span className="tabular-nums text-primary">
                {hovered.engagement.toLocaleString()}
              </span>
            </div>
            <div className={cn("mt-1 flex justify-between gap-2", TEXT.micro)}>
              <span className="inline-flex items-center gap-1.5 text-muted">
                <span aria-hidden className="size-1.5 rounded-full bg-buzz-pink" />
                Reach
              </span>
              <span className="tabular-nums text-primary">
                {(hovered.reach ?? 0).toLocaleString()}
              </span>
            </div>
          </div>
        ) : null}
      </div>

      {/* The chart is pointer-driven; this is the same data for screen readers. */}
      <table className="sr-only">
        <caption>Engagement and reach over time, cumulative</caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Engagement</th>
            <th scope="col">Reach</th>
          </tr>
        </thead>
        <tbody>
          {points.map((point, index) => (
            <tr key={index}>
              <th scope="row">{formatPointDate(point.timestamp, chart.spansYears)}</th>
              <td>{point.engagement.toLocaleString()}</td>
              <td>{(point.reach ?? 0).toLocaleString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
