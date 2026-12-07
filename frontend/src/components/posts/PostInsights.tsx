/**
 * Compact insights row for one linked (or linkable) post.
 * Shared by the org campaign Linked posts card and the brand drop post list.
 *
 * No heading: the tiles sit under a caption that already carries the platform
 * icon and metrics, so "Instagram insights" / "TikTok insights" only repeated
 * what the row above already said. Dropping it also removes a line of height
 * from every card that has tiles.
 *
 * `stacked` is the phone placement: the tiles sit in a column beside the
 * thumbnail instead of under the caption. The column is narrow, so the grid
 * fits as many tiles as its width allows: one per row on a 320px phone, two
 * from 360px, three from about 428px. Measured, not guessed. Same tiles, same
 * order, only the column is narrower.
 */
import { insightMetricsFor, type InsightSource } from "./insightMetrics";
import { cn } from "../../theme/cn";

type Props = {
  post: InsightSource;
  /** Tiles beside the thumbnail on phones: narrower column, wider row gap, no top margin. */
  stacked?: boolean;
};

export default function PostInsights({ post, stacked = false }: Props) {
  const metrics = insightMetricsFor(post);
  if (!metrics || metrics.length === 0) return null;
  return (
    <div className={stacked ? "" : "mt-3"} data-testid="post-insights">
      <dl
        className={
          stacked
            ? // `auto-fit` with a 4rem floor, chosen from measurements: a
              // 7-digit figure is ~63px wide at `text-sm`, so a column must be
              // at least 64px or the value wraps and splits the number. One tile
              // per row at 320px (96px of column), two from 360px (136px, just
              // enough for 2x64 + 8), three from 440px. A 3.75rem floor also
              // gave 62.7px columns at 428px, which broke "1,234,567" in two.
              "grid grid-cols-[repeat(auto-fit,minmax(4rem,1fr))] gap-x-2 gap-y-4"
            : "grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-[repeat(auto-fill,minmax(7rem,1fr))]"
        }
      >
        {metrics.map((metric) => (
          <div key={metric.key} className="min-w-0">
            <dt className="text-xs text-quiet">{metric.label}</dt>
            <dd
              className={cn(
                "mt-0.5 text-sm tabular-nums text-primary",
                // In the narrow stacked column a 100M+ figure is wider than its
                // 64px track at 360px. The browser will not break inside a
                // comma-grouped number, so without this the value draws over the
                // neighbouring tile. Wrapping keeps it inside its own cell.
                stacked && "[overflow-wrap:anywhere]",
              )}
            >
              {metric.value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
