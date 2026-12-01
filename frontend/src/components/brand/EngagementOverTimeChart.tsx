/**
 * Inline SVG dual-series chart for engagement and reach over time. No external
 * chart library.
 *
 * Pen panel: range toggle in the header, dotted paper-09 grid, engagement as a
 * yellow line over a dotted yellow area, reach as a pink line, and a hover
 * tooltip carrying both values. Engagement reads off the left axis and reach off
 * the right one, because reach runs several times higher and a shared axis would
 * flatten the engagement line into the baseline.
 *
 * Both series are cumulative (the API sums to each bucket's end), so the curve
 * rises and the last point matches the KPI tiles above it.
 */
import { useId, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import type { EngagementTimeSeriesPoint } from "../../types/metrics";
import { pulse } from "../../theme/palette";
import { TEXT } from "../../theme/tokens";
import { Card, CardHeader } from "../ui/Card";
import { SegmentedControl } from "../ui/SegmentedControl";
import { StatePanel } from "../ui/StatePanel";
import type { EngagementRange } from "./engagementRanges";
import { ENGAGEMENT_RANGES } from "./engagementRanges";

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

const RANGE_OPTIONS = [
  { id: "week" as const, label: "Week" },
  { id: "month" as const, label: "Month" },
  { id: "year" as const, label: "Year" },
];

function formatDate(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

/**
 * Axis and header label. The year view spans 365 days, so a bare "Dec 27 →
 * Nov 27" reads backwards; add the year only when the span crosses one.
 * Same-month spans (Week, Month) stay terse.
 */
function formatRangeDate(ms: number, withYear: boolean): string {
  return new Date(ms).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(withYear ? { year: "numeric" as const } : {}),
  });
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
  return PADDING.top + (1 - value / max) * INNER_HEIGHT;
}

function buildPath(xs: number[], ys: number[]): string {
  return ys.map((y, i) => `${i === 0 ? "M" : "L"} ${xs[i]} ${y}`).join(" ");
}

export default function EngagementOverTimeChart({
  points,
  range,
  onRangeChange,
  isFetching = false,
}: EngagementOverTimeChartProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  // SVG `id` is document-global: two charts, or two series, must not share a
  // pattern id or one fill silently wins.
  const fillId = useId();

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
    const reachMax = niceMax(points.reduce((acc, p) => Math.max(acc, p.reach), 0));
    const engagementYs = points.map((p) => yFor(p.engagement, engagementMax));
    const reachYs = points.map((p) => yFor(p.reach, reachMax));
    const engagementLine = buildPath(xs, engagementYs);
    const areaPath = `${engagementLine} L ${xs[xs.length - 1]} ${PADDING.top + INNER_HEIGHT} L ${xs[0]} ${PADDING.top + INNER_HEIGHT} Z`;
    // A window longer than a calendar year can't be labelled "Dec 27 → Nov 27"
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
      areaPath,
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
        <SegmentedControl
          label="Chart range"
          options={RANGE_OPTIONS}
          value={range}
          onChange={onRangeChange}
          disabled={isFetching}
        />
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
    <Card kind="panel" pad="card">
      {header}

      <div
        className="mb-4 flex flex-wrap items-center gap-5 text-muted"
        style={{ fontSize: 12 }}
      >
        <span className="inline-flex items-center gap-2">
          <span
            aria-hidden
            className="size-2 rounded-full"
            style={{ background: pulse.yellow }}
          />
          Engagement
        </span>
        <span className="inline-flex items-center gap-2">
          <span
            aria-hidden
            className="size-2 rounded-full"
            style={{ background: pulse.pink }}
          />
          Reach
        </span>
      </div>

      <div className="relative">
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
                  className="fill-quiet"
                  style={{ fontSize: 11 }}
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
              className="fill-quiet"
              style={{ fontSize: 11 }}
            >
              {Math.round(tick).toLocaleString()}
            </text>
          ))}

          {xLabelIdx.map((index) => (
            <text
              key={`x-${index}`}
              x={chart.xs[index]}
              y={PADDING.top + INNER_HEIGHT + 16}
              textAnchor={index === 0 ? "start" : index === points.length - 1 ? "end" : "middle"}
              className="fill-quiet"
              style={{ fontSize: 11 }}
            >
              {formatRangeDate(points[index].timestamp, chart.spansYears)}
            </text>
          ))}

          <defs>
            <pattern
              id={fillId}
              width="8"
              height="8"
              patternUnits="userSpaceOnUse"
            >
              <circle cx="2" cy="2" r="1.2" fill={pulse.yellow} opacity="0.38" />
            </pattern>
          </defs>
          <path d={chart.areaPath} fill={`url(#${fillId})`} />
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

          {hoverIdx != null ? (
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
            <p className="mb-2 text-quiet" style={{ fontSize: 12 }}>
              {formatDate(hovered.timestamp)}
            </p>
            <div className="flex justify-between gap-2" style={{ fontSize: 12 }}>
              <span className="inline-flex items-center gap-1.5 text-muted">
                <span
                  aria-hidden
                  className="size-1.5 rounded-full"
                  style={{ background: pulse.yellow }}
                />
                Engagement
              </span>
              <span className="tabular-nums text-primary">
                {hovered.engagement.toLocaleString()}
              </span>
            </div>
            <div className="mt-1 flex justify-between gap-2" style={{ fontSize: 12 }}>
              <span className="inline-flex items-center gap-1.5 text-muted">
                <span
                  aria-hidden
                  className="size-1.5 rounded-full"
                  style={{ background: pulse.pink }}
                />
                Reach
              </span>
              <span className="tabular-nums text-primary">
                {hovered.reach.toLocaleString()}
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
              <th scope="row">{formatDate(point.timestamp)}</th>
              <td>{point.engagement.toLocaleString()}</td>
              <td>{point.reach.toLocaleString()}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <p className={`mt-4 ${TEXT.meta}`}>
        Showing the {ENGAGEMENT_RANGES[range].label.toLowerCase()} view: the last{" "}
        {ENGAGEMENT_RANGES[range].days} days of activity.
      </p>
    </Card>
  );
}
