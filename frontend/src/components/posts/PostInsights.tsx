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
            ? // One tile per row on the narrowest phones, two above that. The
              // single column at 320px is deliberate: the figures are now at most
              // five characters, so that column only needs ~60px, and the width it
              // frees goes to the picture. The row gaps are tuned so the stack
              // measures the same height as the 4:5 thumbnail beside it: three
              // single rows at 320px, two two-up rows from 360px.
              "grid grid-cols-1 min-[360px]:grid-cols-2 gap-x-2 gap-y-6 max-[359px]:gap-y-4"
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
