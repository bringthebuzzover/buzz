import { useMemo, useState } from "react";
import type { BrandTopRegion } from "../../api/hooks/useBrandHooks";
import { GAP, TEXT } from "../../theme/tokens";
import { cn } from "../../theme/cn";
import { Card, CardHeader } from "../ui/Card";
import { SegmentedControl } from "../ui/SegmentedControl";
import { StatePanel } from "../ui/StatePanel";

type Metric = "reach" | "engagement";

const METRIC_OPTIONS = [
  { id: "reach" as const, label: "Reach" },
  { id: "engagement" as const, label: "Engagement" },
];

/** Unmapped participants (erased orgs, pre-ship-to rows) are still real reach. */
const UNKNOWN_LABEL = "Unknown";

function share(part: number, total: number): number {
  return total > 0 ? (part / total) * 100 : 0;
}

function formatPercent(value: number): string {
  // One decimal, but a real zero should read "0%" rather than "0.0%".
  if (value === 0) return "0%";
  if (value < 0.1) return "<0.1%";
  return `${value.toFixed(1)}%`;
}

/**
 * Where a brand's reported activity came from, grouped by BEA region.
 *
 * Every row the API returns is shown, including regions with no campuses or no
 * campaigns yet: an absent region reads as "nothing here", which is the useful
 * thing for a brand deciding where to run next, and it keeps the panel a fixed
 * length as campaigns come and go.
 *
 * Both metrics arrive in one response, so switching the ranking never refetches.
 * The panel covers every drop in the report, which is what the KPI tiles above
 * it show; it is deliberately not tied to the chart's range.
 */
export default function TopRegionsPanel({
  regions,
  loading = false,
  error = false,
}: {
  regions: readonly BrandTopRegion[];
  loading?: boolean;
  error?: boolean;
}) {
  const [metric, setMetric] = useState<Metric>("reach");

  const { rows, total } = useMemo(() => {
    const sum = regions.reduce((acc, row) => acc + row[metric], 0);
    const sorted = [...regions].sort((a, b) => {
      // Rank purely by value: a bar list that is not monotonic reads as a bug.
      if (b[metric] !== a[metric]) return b[metric] - a[metric];
      // Ties keep the API's canonical BEA order. `sort` is stable, so returning
      // 0 preserves it; sorting by name here would silently reorder the zero
      // rows out of BEA sequence. Unknown always ranks last.
      if (a.region === b.region) return 0;
      if (a.region === null) return 1;
      if (b.region === null) return -1;
      return 0;
    });
    return { rows: sorted, total: sum };
  }, [regions, metric]);

  const header = (
    <CardHeader
      title="Top regions"
      description={`Share of total ${metric} across all drops.`}
      actions={
        <SegmentedControl
          label="Rank regions by"
          options={METRIC_OPTIONS}
          value={metric}
          onChange={setMetric}
        />
      }
      className="mb-4 lg:flex-nowrap"
    />
  );

  if (loading) {
    return (
      <Card kind="panel" pad="card">
        {header}
        <StatePanel>Loading regions…</StatePanel>
      </Card>
    );
  }

  if (error) {
    return (
      <Card kind="panel" pad="card">
        {header}
        <StatePanel tone="danger">Top regions is temporarily unavailable.</StatePanel>
      </Card>
    );
  }

  if (rows.length === 0) {
    return (
      <Card kind="panel" pad="card">
        {header}
        <StatePanel>
          No regional data yet — it appears once an accepted organization has linked
          a post.
        </StatePanel>
      </Card>
    );
  }

  return (
    <Card kind="panel" pad="card" className="flex min-w-0 flex-col">
      {header}
      {/* `justify-between` spreads eight rows across the height the grid hands
          the card, so this panel and the chart stay an equal-height pair. */}
      <ol
        className={cn("flex min-h-0 flex-1 flex-col justify-between", GAP.tight)}
        data-testid="top-region-list"
      >
        {rows.map((row, index) => {
          const percent = share(row[metric], total);
          const label = row.region ?? UNKNOWN_LABEL;
          const empty = row[metric] === 0;
          return (
            <li key={row.region ?? "unknown"} data-testid="top-region-row">
              <div className="flex items-baseline justify-between gap-3">
                <span className="flex min-w-0 items-baseline gap-2">
                  <span className={cn(TEXT.meta, "w-5 shrink-0 tabular-nums text-quiet")}>
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <span
                    data-testid="top-region-name"
                    className={cn(
                      "min-w-0 truncate",
                      row.region === null || empty ? "text-muted" : "text-primary",
                    )}
                    title={label}
                  >
                    {label}
                  </span>
                </span>
                <span
                  data-testid="top-region-percent"
                  className={cn(
                    TEXT.meta,
                    "shrink-0 tabular-nums",
                    empty ? "text-quiet" : "text-primary",
                  )}
                >
                  {formatPercent(percent)}
                </span>
              </div>
              {/* Inert track: paper-09 fill and the same 4px height as the drop
                  stepper's track, so a zero row reads as "none here". Offset by
                  the rank column (w-5 + gap-2 = 28px) to sit under the name. */}
              <div className="mt-1.5 ml-7 h-1 overflow-hidden rounded-full bg-buzz-paper09">
                <div
                  data-testid="top-region-bar"
                  className="h-full rounded-full bg-accent"
                  style={{ width: empty ? "0%" : `${Math.max(2, percent)}%` }}
                />
              </div>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}
